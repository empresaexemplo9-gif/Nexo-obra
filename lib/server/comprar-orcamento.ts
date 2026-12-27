import type { z } from "zod";
import {
  ApiError,
  auditStatement,
  requireFerramenta,
  requireModulePermission,
  type OrganizationContext,
} from "./backend";
import type { pedidoNovo } from "./compras-entrada";
import { eventoStatement, guardaDeRevisao } from "./compras";
import { carregarLinhas } from "./orcamento";
import { numeroDoPedido } from "@/lib/compras";
import { unidadePiso } from "@/lib/levantamento";

type Pedido = z.infer<typeof pedidoNovo>;
const norma = (s: string) => s.trim().toLowerCase();
type Produto = { id: string; unit: string; name: string; active: number };
type Linha = {
  budgetId: string;
  productId: string | null;
  description: string;
  unit: string;
  qty: number;
  cost: number;
  before: number;
  beforeCost: number;
  beforeUnit: string;
};
export async function comprarOrcamento(ctx: OrganizationContext, data: Pedido) {
  requireModulePermission(ctx, "budgets", "view");
  requireFerramenta(ctx, "budgets");
  requireFerramenta(ctx, "purchases");
  if (data.items.length)
    throw new ApiError(400, "mixed_source", "Crie pedidos separados para itens avulsos e orçados.");
  const { db } = ctx,
    org = ctx.organization.id;
  const b = await db
    .prepare("SELECT id,code,version,project_id FROM budget_versions WHERE id=?1 AND organization_id=?2")
    .bind(data.budgetVersionId, org)
    .first<{ id: string; code: string; version: number; project_id: string | null }>();
  if (!b) throw new ApiError(404, "budget_not_found", "Orçamento não encontrado.");
  if (b.project_id && data.projectId && b.project_id !== data.projectId)
    throw new ApiError(400, "wrong_project", "O orçamento é de outra obra.");
  const project = b.project_id ?? data.projectId;
  const all = (await carregarLinhas(db, b.id)).filter((x) => x.kind === "item");
  const byId = new Map(all.map((x) => [x.id, x]));
  const choices = data.budgetSelection;
  if (choices && new Set(choices.map((x) => x.itemId)).size !== choices.length)
    throw new ApiError(400, "duplicate_line", "Não repita um item do orçamento.");
  const chosen = new Map(choices?.map((x) => [x.itemId, x]));
  if (choices?.some((x) => !byId.has(x.itemId)))
    throw new ApiError(400, "wrong_item", "Escolha linhas da versão selecionada.");
  const linked = await db
    .prepare("SELECT id,name,unit,active FROM purchase_products WHERE organization_id=?1 AND active=1")
    .bind(org)
    .all<Produto>();
  const products = new Map(linked.results.map((p) => [p.id, p]));
  const newProducts = new Map<string, string>();
  const lines: Linha[] = [],
    batch = [];
  for (const row of all) {
    const c = chosen.get(row.id);
    if (choices && !c) continue;
    if (!c && row.quantity <= 0) continue;
    if (
      c &&
      (row.quantity !== c.quantity ||
        row.unitCostCents !== c.costCents ||
        row.description !== c.description ||
        row.unit !== c.unit)
    )
      throw new ApiError(409, "budget_changed", "O orçamento mudou. Reabra a prévia.");
    const material = row.costType === "material";
    let productId = c ? c.productId : (row.productId ?? null);
    let unit = row.unit,
      qty = Math.round(row.quantity * 1000) / 1000,
      cost = row.unitCostCents;
    const label =
      row.takeoff && !row.takeoff.labor && !row.takeoff.edited
        ? "Piso " + row.takeoff.floor + (row.takeoff.coverage ? ` · ${row.takeoff.coverage} m²/cx` : "")
        : row.description;
    if (!choices && !productId && material) {
      const hits = linked.results.filter((p) => norma(p.name) === norma(label) && norma(p.unit) === norma(unit));
      if (hits.length > 1) throw new ApiError(409, "ambiguous_product", "Escolha o produto no comparativo de itens.");
      productId = hits[0]?.id ?? null;
    }
    if (productId) {
      const p = products.get(productId);
      if (!p) throw new ApiError(400, "invalid_product", "Produto indisponível nesta empresa.");
      if (norma(p.unit) !== norma(unit) && !(unidadePiso(unit) && unidadePiso(unit) === unidadePiso(p.unit))) {
        if (unidadePiso(unit) !== "m²" || unidadePiso(p.unit) !== "cx" || !c?.coverage)
          throw new ApiError(400, "incompatible_unit", "Confira a unidade do produto e a cobertura da caixa.");
        qty = Math.ceil(Math.round(row.quantity * 10000) / Math.round(c.coverage * 10000));
        cost = Math.round(c.coverage * cost);
      }
      unit = p.unit;
    } else if (c?.createProduct || (!choices && material)) {
      const key = JSON.stringify([norma(label), norma(unit)]);
      productId = newProducts.get(key) ?? crypto.randomUUID();
      if (!newProducts.has(key)) {
        newProducts.set(key, productId);
        batch.push(
          db
            .prepare(
              `INSERT INTO purchase_products(id,organization_id,name,unit,category,reference_cost_cents,reference_label,created_at,updated_at)
          VALUES(?1,?2,?3,?4,'Orçamento',?5,?6,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
            )
            .bind(productId, org, label, unit, cost, `${b.code} v${b.version}`),
        );
        batch.push(auditStatement(ctx, "purchase_product.created", "purchase_product", productId, { budgetId: b.id }));
      }
    } else if (material)
      throw new ApiError(400, "link_required", "Associe os materiais ao cadastro antes de continuar.");
    if (!Number.isFinite(qty) || qty <= 0 || qty > 10000000 || cost > 100000000000)
      throw new ApiError(400, "invalid_quantity", "Quantidade ou custo fora do limite de Compras.");
    lines.push({
      budgetId: row.id,
      productId,
      description: row.description,
      unit,
      qty,
      cost,
      before: row.quantity,
      beforeCost: row.unitCostCents,
      beforeUnit: row.unit,
    });
  }
  if (!lines.length)
    throw new ApiError(400, "no_items", "Este orçamento não possui itens selecionados com quantidade positiva.");
  const next = await db
    .prepare("SELECT COALESCE(MAX(number),0)+1 AS n FROM purchase_requests WHERE organization_id=?1")
    .bind(org)
    .first<{ n: number }>();
  const orders = [];
  for (let i = 0; i < lines.length; i += 200) {
    const part = lines.slice(i, i + 200);
    const id = crypto.randomUUID(),
      number = Number(next?.n ?? 1) + orders.length;
    const title =
      lines.length > 200 ? `${data.title.slice(0, 125)} (${1 + i / 200}/${Math.ceil(lines.length / 200)})` : data.title;
    batch.push(
      db
        .prepare(
          `INSERT INTO purchase_requests (id,organization_id,number,project_id,title,status,priority,needed_by,delivery_address,notes,revision,created_by_name,created_at,updated_at)
      VALUES(?1,?2,?3,?4,?5,'a_orcar',?6,?7,?8,?9,1,?10,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`,
        )
        .bind(
          id,
          org,
          number,
          project,
          title,
          data.priority,
          data.neededBy,
          data.deliveryAddress,
          data.notes,
          ctx.user.displayName,
        ),
    );
    for (const [pos, x] of part.entries()) {
      batch.push(
        db
          .prepare(
            `INSERT INTO purchase_request_items (id,organization_id,request_id,product_id,position,description,unit,quantity,received_quantity,reference_cost_cents,budget_item_id)
        SELECT ?1,?2,?3,?4,?5,?6,?7,?8,0,?9,bi.id FROM budget_items bi WHERE bi.id=?10 AND bi.budget_version_id=?11 AND bi.quantity=?12 AND bi.unit_cost_cents=?13 AND bi.unit=?14 AND bi.description=?6
        AND NOT EXISTS (SELECT 1 FROM purchase_request_items pi JOIN purchase_requests pr ON pr.id=pi.request_id WHERE pi.organization_id=?2 AND pi.budget_item_id=bi.id AND pr.status<>'cancelado')`,
          )
          .bind(
            crypto.randomUUID(),
            org,
            id,
            x.productId,
            pos,
            x.description,
            x.unit,
            x.qty,
            x.cost,
            x.budgetId,
            b.id,
            x.before,
            x.beforeCost,
            x.beforeUnit,
          ),
        guardaDeRevisao(ctx),
      );
    }
    const code = numeroDoPedido(number);
    orders.push({ id, code, count: part.length });
    batch.push(
      eventoStatement(ctx, id, "criado", `${code} · ${part.length} itens do orçamento ${b.code} v${b.version}`),
      auditStatement(ctx, "purchase_request.created", "purchase_request", id, {
        number,
        budgetVersionId: b.id,
        items: part.length,
      }),
    );
  }
  try {
    await db.batch(batch);
  } catch (e) {
    if (/integer overflow|UNIQUE constraint/i.test(String(e)))
      throw new ApiError(
        409,
        "budget_purchase_conflict",
        "Um item já está em pedido ativo ou foi alterado. Reabra a prévia para conferir.",
      );
    throw e;
  }
  return Response.json(
    {
      created: true,
      ...orders[0],
      orders,
      imported: lines.length,
      excluded: all.length - lines.length,
      unlinked: lines.filter((x) => !x.productId).length,
    },
    { status: 201 },
  );
}
