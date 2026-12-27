import { z } from "zod";
import {
  apiRoute,
  ApiError,
  auditStatement,
  requireModulePermission,
  requireFerramenta,
  requireOrganizationContext,
  jsonBody,
  validationError,
} from "@/lib/server/backend";
import { abrirLayout } from "@/lib/server/layouts";
import { fatorDePreco, LIMITE_DE_LINHAS, recalcularTotais, MENSAGEM_TRAVADO } from "@/lib/server/orcamento";
import { guardaDeRevisao } from "@/lib/server/compras";
import { levantarPiso, unidadePiso, type OrigemPiso } from "@/lib/levantamento";

const previousSchema = z
  .object({
    id: z.string(),
    quantity: z.number(),
    unitCostCents: z.number(),
    unitPriceCents: z.number(),
    revision: z.number(),
  })
  .nullable();
const entrada = z
  .object({
    revision: z.number().int().positive(),
    budgetId: z.string().min(1).max(80).nullable(),
    code: z.string().trim().max(40).default(""),
    confirmed: z.literal(true),
    rooms: z
      .array(
        z
          .object({
            roomId: z.string().min(1).max(40),
            loss: z.number().min(0).max(100),
            deduction: z.number().min(0).max(1000000),
            coverage: z.number().min(0.0001).max(100000).nullable(),
            productId: z.string().uuid().nullable(),
            costCents: z.number().int().min(0).max(100000000000),
            previous: previousSchema,
            labor: z
              .object({ costCents: z.number().int().min(0).max(100000000000), previous: previousSchema })
              .nullable()
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(120),
  })
  .strict();

export async function POST(request: Request, route: { params: Promise<{ layoutId: string }> }) {
  return apiRoute(async () => {
    const ctx = await requireOrganizationContext(request);
    requireModulePermission(ctx, "studio", "view");
    requireFerramenta(ctx, "layout");
    requireModulePermission(ctx, "budgets", "edit");
    requireFerramenta(ctx, "budgets");
    const parsed = entrada.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const input = parsed.data,
      org = ctx.organization.id,
      db = ctx.db;
    const layout = await abrirLayout(ctx, (await route.params).layoutId);
    if (layout.revision !== input.revision)
      throw new ApiError(409, "stale_layout", "O layout mudou. Abra a revisão atual antes de orçar.");
    if (!layout.projectId) throw new ApiError(400, "no_project", "Vincule o layout a uma obra e salve.");
    if (new Set(input.rooms.map((r) => r.roomId)).size !== input.rooms.length)
      throw new ApiError(400, "duplicate_room", "Selecione o ambiente uma única vez.");
    const budgetId = input.budgetId ?? crypto.randomUUID();
    const batch = [];
    let factor = 1,
      code = input.code,
      version = 1;
    if (input.budgetId) {
      const budget = await db
        .prepare(
          "SELECT code, version, status, bdi_percent, margin_percent FROM budget_versions WHERE id=?1 AND organization_id=?2 AND project_id=?3",
        )
        .bind(budgetId, org, layout.projectId)
        .first<{ code: string; version: number; status: string; bdi_percent: number; margin_percent: number }>();
      if (!budget) throw new ApiError(404, "wrong_budget", "Escolha um orçamento desta obra.");
      if (budget.status !== "draft") throw new ApiError(409, "budget_locked", MENSAGEM_TRAVADO);
      factor = fatorDePreco(budget.bdi_percent, budget.margin_percent);
      code = budget.code;
      version = budget.version;
      batch.push(
        db
          .prepare(
            `UPDATE budget_versions SET updated_at=CURRENT_TIMESTAMP WHERE id=?1 AND organization_id=?2 AND status='draft'
        AND bdi_percent=?3 AND margin_percent=?4`,
          )
          .bind(budgetId, org, budget.bdi_percent, budget.margin_percent),
        guardaDeRevisao(ctx),
      );
    } else {
      if (code.length < 2) throw new ApiError(400, "missing_code", "Dê um código ao novo orçamento.");
      batch.push(
        db
          .prepare(
            `INSERT INTO budget_versions(id,organization_id,project_id,code,version,status,created_at,updated_at)
        SELECT ?1,?2,?3,?4,1,'draft',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP WHERE NOT EXISTS(SELECT 1 FROM budget_versions WHERE organization_id=?2 AND code=?4)`,
          )
          .bind(budgetId, org, layout.projectId, code),
        guardaDeRevisao(ctx),
      );
    }
    const products = new Map<
      string,
      {
        name: string;
        unit: string;
        reference_cost_cents: number | null;
        source: string;
        source_reference: string | null;
      }
    >();
    if (input.rooms.some((r) => r.productId)) {
      requireModulePermission(ctx, "purchases", "view");
      requireFerramenta(ctx, "purchases");
      const ids = [...new Set(input.rooms.map((r) => r.productId).filter(Boolean))];
      const rows = await db
        .prepare(
          `SELECT id,name,unit,reference_cost_cents,source,source_reference FROM purchase_products
        WHERE organization_id=?1 AND active=1 AND id IN (SELECT value FROM json_each(?2))`,
        )
        .bind(org, JSON.stringify(ids))
        .all<{
          id: string;
          name: string;
          unit: string;
          reference_cost_cents: number | null;
          source: string;
          source_reference: string | null;
        }>();
      for (const row of rows.results) products.set(row.id, row);
    }
    for (const choice of input.rooms) {
      const room = layout.content.comodos.find((r) => r.id === choice.roomId);
      if (!room) throw new ApiError(400, "room_missing", "Ambiente inexistente nesta revisão.");
      const calc = levantarPiso(room, choice);
      if (!calc.valid) throw new ApiError(400, "invalid_area", `Confira a área e as perdas de ${calc.name}.`);
      const product = choice.productId ? products.get(choice.productId) : null;
      if (choice.productId && (!product || unidadePiso(product.unit) !== calc.unit))
        throw new ApiError(400, "product_mismatch", "Produto indisponível ou unidade incompatível.");
      if (product?.reference_cost_cents != null && product.reference_cost_cents !== choice.costCents)
        throw new ApiError(409, "cost_changed", "O preço mudou. Reabra o levantamento.");
      const { previous: materialPrevious, labor, ...config } = choice;
      for (const kind of labor ? ["material", "mao_de_obra"] : ["material"]) {
        const installation = kind === "mao_de_obra";
        const previous = installation ? labor!.previous : materialPrevious;
        const cost = installation ? labor!.costCents : choice.costCents;
        const qty = installation ? calc.net : calc.quantity;
        const unit = installation ? "m²" : (product?.unit ?? calc.unit);
        const linked = installation ? null : product;
        const info: OrigemPiso = {
          ...config,
          ...(installation ? { labor: true, productId: null, coverage: null, loss: 0, costCents: cost } : {}),
          room: calc.name,
          floor: calc.floor,
          area: calc.area,
          covered: installation ? calc.net : calc.covered,
          unit,
          layoutId: layout.id,
          revision: layout.revision,
        };
        const description =
          `${installation ? "Assentamento de piso" : (product?.name ?? "Piso " + calc.floor)} · ${calc.name}`.slice(
            0,
            300,
          );
        const price = Math.round(cost * factor);
        if (price > 100000000000 || !Number.isSafeInteger(Math.round(price * qty)))
          throw new ApiError(400, "too_large", "O valor excede o limite do orçamento.");
        const memory = `${layout.name} · rev. ${layout.revision} · ${installation ? `Instalação · ${calc.area} − ${choice.deduction} = ${calc.net} m² úteis, sem perda` : calc.calc}`;
        const source =
          linked?.source === "biblioteca"
            ? "library"
            : linked && ["sinapi", "goinfra"].includes(linked.source)
              ? linked.source
              : "manual";
        // A linha só existe uma vez por ambiente e versão. A guarda desfaz o lote em caso de conflito.
        const args = [
          budgetId,
          layout.id,
          choice.roomId,
          JSON.stringify(info),
          info.productId,
          description,
          unit,
          qty,
          cost,
          price,
          memory,
          source,
          linked?.source_reference ?? null,
          org,
          layout.revision,
          layout.projectId,
        ];
        const stillCurrent =
          "EXISTS(SELECT 1 FROM layouts WHERE id=?2 AND organization_id=?14 AND revision=?15 AND project_id=?16)";
        if (previous) {
          batch.push(
            db
              .prepare(
                `UPDATE budget_items SET takeoff_json=?4,product_id=?5,description=?6,unit=?7,quantity=?8,unit_cost_cents=?9,unit_price_cents=?10,calc_memory=?11,
          source=?12,source_reference=?13,cost_type=?22 WHERE budget_version_id=?1 AND layout_id=?2 AND room_id=?3 AND ${stillCurrent}
          AND id=?17 AND quantity=?18 AND unit_cost_cents=?19 AND unit_price_cents=?20 AND json_extract(takeoff_json,'$.revision')=?21`,
              )
              .bind(
                ...args,
                previous.id,
                previous.quantity,
                previous.unitCostCents,
                previous.unitPriceCents,
                previous.revision,
                kind,
              ),
          );
        } else {
          batch.push(
            db
              .prepare(
                `INSERT INTO budget_items(id,budget_version_id,layout_id,room_id,takeoff_json,product_id,description,unit,quantity,unit_cost_cents,unit_price_cents,calc_memory,source,source_reference,kind,cost_type,sort_order)
          SELECT ?17,?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,'item',?19,COALESCE((SELECT MAX(sort_order)+1 FROM budget_items WHERE budget_version_id=?1),0)
          WHERE ${stillCurrent} AND (SELECT COUNT(*) FROM budget_items WHERE budget_version_id=?1) < ?18`,
              )
              .bind(...args, crypto.randomUUID(), LIMITE_DE_LINHAS, kind),
          );
        }
        batch.push(guardaDeRevisao(ctx));
      }
    }
    batch.push(
      recalcularTotais(db, budgetId, org),
      auditStatement(ctx, "budget.layout_imported", "budget", budgetId, {
        layoutId: layout.id,
        revision: layout.revision,
        count: input.rooms.length,
      }),
    );
    try {
      await db.batch(batch);
    } catch (e) {
      if (/integer overflow|UNIQUE constraint/i.test(String(e)))
        throw new ApiError(
          409,
          "takeoff_conflict",
          "Verifique se o código já existe, o limite de 2.000 linhas e se o desenho ou orçamento mudou. Reabra o levantamento.",
        );
      throw e;
    }
    return Response.json({ budgetId, code, version, count: input.rooms.length });
  });
}
