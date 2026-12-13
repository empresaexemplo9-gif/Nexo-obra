import { z } from "zod";

import {
  ApiError, apiRoute, jsonBody, requireModulePermission, requireOrganizationContext, validationError,
} from "@/lib/server/backend";
import { dia, quantidade } from "@/lib/server/compras-entrada";
import { hojeDaEmpresa } from "@/lib/server/compras";
import { CENTRAL, saldoDe } from "@/lib/server/estoque";

export const dynamic = "force-dynamic";

const transferencia = z.object({
  clientKey: z.string().uuid(),
  productId: z.string().uuid(),
  from: z.string().min(1).max(80),
  to: z.string().min(1).max(80),
  quantity: quantidade,
  occurredOn: dia.optional(),
  note: z.string().trim().max(500).default(""),
}).strict().refine((t) => t.from !== t.to, { message: "Escolha um destino diferente da origem.", path: ["to"] });

const fmt = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
type Contexto = Awaited<ReturnType<typeof requireOrganizationContext>>;

async function local(context: Contexto, valor: string, campo: "from" | "to"): Promise<string | null> {
  if (valor === CENTRAL) return null;
  const projeto = await context.db.prepare("SELECT id FROM projects WHERE id = ?1 AND organization_id = ?2").bind(valor, context.organization.id).first<{ id: string }>();
  if (!projeto) throw new ApiError(400, "project_not_found", campo === "from" ? "A obra de origem não pertence a esta empresa." : "A obra de destino não pertence a esta empresa.");
  return projeto.id;
}

// Transferência entre locais (depósito central ↔ obra, obra ↔ obra). São dois movimentos —
// saída na origem e entrada no destino — gravados juntos ou nenhum: material não some no
// caminho nem aparece em dobro. A saída só grava se o saldo da origem cobrir, conferido
// na própria instrução, e a entrada só grava se a saída gravou.
export async function POST(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "purchases", "edit");
    const parsed = transferencia.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const t = parsed.data;
    const org = context.organization.id;
    const repetida = () => context.db.prepare("SELECT id FROM stock_movements WHERE organization_id = ?1 AND client_key = ?2").bind(org, t.clientKey).first<{ id: string }>();
    const anterior = await repetida();
    if (anterior) return Response.json({ id: anterior.id, replayed: true });

    const produto = await context.db.prepare("SELECT id, name, unit FROM purchase_products WHERE id = ?1 AND organization_id = ?2 AND active = 1")
      .bind(t.productId, org).first<{ id: string; name: string; unit: string }>();
    if (!produto) throw new ApiError(400, "product_not_found", "Produto não encontrado no cadastro desta empresa.");
    const origem = await local(context, t.from, "from");
    const destino = await local(context, t.to, "to");
    const hoje = hojeDaEmpresa(context);
    const quando = t.occurredOn ?? hoje;
    if (quando > hoje) throw validationError({ occurredOn: ["A data não pode estar no futuro."] });

    // O material chega ao destino pelo custo médio das entradas com custo na origem.
    // Sem nenhuma entrada com custo, segue sem custo — nada é estimado.
    const medio = await context.db.prepare(
      `SELECT CAST(ROUND(SUM(quantity * unit_cost_cents) / SUM(quantity)) AS INTEGER) AS custo FROM stock_movements
       WHERE organization_id = ?1 AND product_id = ?2 AND COALESCE(project_id, 'central') = COALESCE(?3, 'central') AND quantity > 0 AND unit_cost_cents IS NOT NULL`,
    ).bind(org, produto.id, origem).first<{ custo: number | null }>();
    const custo = medio?.custo ?? null;

    const saida = crypto.randomUUID();
    const entrada = crypto.randomUUID();
    const agora = new Date().toISOString();
    const inserir = `INSERT INTO stock_movements (id, organization_id, product_id, project_id, kind, quantity, unit_cost_cents, source, request_id, client_key, note, occurred_on, author_name, created_at)`;
    const lote = [
      context.db.prepare(
        `${inserir} SELECT ?1, ?2, ?3, ?4, 'baixa', ?5, ?6, 'transferencia', NULL, ?7, ?8, ?9, ?10, ?11
         WHERE (SELECT COALESCE(SUM(quantity), 0) FROM stock_movements WHERE organization_id = ?2 AND product_id = ?3 AND COALESCE(project_id, 'central') = COALESCE(?4, 'central')) + ?5 >= -0.0000001`,
      ).bind(saida, org, produto.id, origem, -t.quantity, custo, t.clientKey, t.note, quando, context.user.displayName, agora),
      context.db.prepare(
        `${inserir} SELECT ?1, ?2, ?3, ?4, 'entrada', ?5, ?6, 'transferencia', NULL, ?7, ?8, ?9, ?10, ?11 WHERE changes() = 1`,
      ).bind(entrada, org, produto.id, destino, t.quantity, custo, `${t.clientKey}:destino`, t.note, quando, context.user.displayName, agora),
      context.db.prepare(
        `INSERT INTO audit_events (id, organization_id, actor_user_id, action, entity_type, entity_id, metadata_json, created_at)
         SELECT ?1, ?2, ?3, 'stock.transferencia', 'stock_movement', ?4, ?5, ?6 WHERE changes() = 1`,
      ).bind(crypto.randomUUID(), org, context.member.externalUserId, saida, JSON.stringify({ productId: produto.id, from: t.from, to: t.to, quantity: t.quantity, entradaId: entrada }), Date.now()),
    ];
    let resultado;
    try { resultado = await context.db.batch(lote); }
    catch (error) {
      if (String(error).includes("UNIQUE constraint")) { const r = await repetida(); if (r) return Response.json({ id: r.id, replayed: true }); }
      throw error;
    }
    if (!resultado[0]?.meta?.changes) {
      const saldo = await saldoDe(context, produto.id, origem);
      throw new ApiError(409, "insufficient_stock", `Saldo de ${produto.name} na origem é ${fmt(saldo)} ${produto.unit}; não dá para transferir ${fmt(t.quantity)}.`, { balance: saldo });
    }
    return Response.json({ id: saida, entradaId: entrada, fromBalance: await saldoDe(context, produto.id, origem), toBalance: await saldoDe(context, produto.id, destino) }, { status: 201 });
  });
}
