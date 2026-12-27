// Regras de servidor do orçamento que mais de uma rota usa: total do cabeçalho, leitura
// dos itens em ordem de etapa e fator de preço.
import { TIPOS_DE_CUSTO, type LinhaOrcamento, type TipoDeCusto } from "@/lib/orcamento-analise";

/**
 * Regra única de arredondamento: cada linha vale ROUND(quantidade × valor unitário) em
 * centavos, e o total é a soma dessas linhas já arredondadas. Arredondar a soma (como
 * era antes) fazia o cabeçalho divergir da soma das linhas com quantidade fracionada:
 * três linhas de 0,5 × R$ 1,01 mostram R$ 0,51 cada (R$ 1,53) e o total dizia R$ 1,52.
 */
export const TOTAL_DA_LINHA_SQL = "CAST(ROUND(quantity * unit_price_cents) AS INTEGER)";
export const CUSTO_DA_LINHA_SQL = "CAST(ROUND(quantity * unit_cost_cents) AS INTEGER)";

/** Limite de linhas (itens + etapas) por versão. */
export const LIMITE_DE_LINHAS = 2000;

/** Recalcula custo direto e total do cabeçalho. Etapa (kind = 'group') nunca entra na soma. */
export function recalcularTotais(db: D1Database, budgetId: string, organizationId: string) {
  return db.prepare(`UPDATE budget_versions SET
    direct_cost_cents = (SELECT COALESCE(SUM(${CUSTO_DA_LINHA_SQL}), 0) FROM budget_items WHERE budget_version_id = ?1 AND kind = 'item'),
    total_cents = (SELECT COALESCE(SUM(${TOTAL_DA_LINHA_SQL}), 0) FROM budget_items WHERE budget_version_id = ?1 AND kind = 'item'),
    updated_at = CURRENT_TIMESTAMP
    WHERE id = ?1 AND organization_id = ?2`).bind(budgetId, organizationId);
}

/** Condição de escrita: a versão é desta empresa e ainda é rascunho. `?v` e `?o` são os parâmetros. */
export const rascunhoDaEmpresa = (versao: string, organizacao: string) =>
  `EXISTS (SELECT 1 FROM budget_versions WHERE id = ${versao} AND organization_id = ${organizacao} AND status = 'draft')`;

export const MENSAGEM_TRAVADO = "O orçamento foi enviado e está imutável. Crie uma nova versão para alterar os itens.";

/** Fator que leva o custo ao preço automático: (1 + BDI) × (1 + margem). */
export const fatorDePreco = (bdiPercent: number, marginPercent: number) => (1 + bdiPercent / 100) * (1 + marginPercent / 100);

export type ItemRow = {
  id: string; parent_item_id: string | null; sort_order: number; code: string | null; description: string; unit: string;
  quantity: number; unit_cost_cents: number; unit_price_cents: number; source: string; source_reference: string | null;
  kind: string; cost_type: string; calc_memory: string; takeoff_json?: string | null; product_id?: string | null; total_cents: number; cost_total_cents: number;
};

export const itemSelect = `SELECT id, parent_item_id, sort_order, code, description, unit, quantity, unit_cost_cents, unit_price_cents,
  source, source_reference, kind, cost_type, calc_memory, takeoff_json, product_id,
  ${TOTAL_DA_LINHA_SQL} AS total_cents, ${CUSTO_DA_LINHA_SQL} AS cost_total_cents
  FROM budget_items`;

export type ItemResposta = LinhaOrcamento & {
  source: string; sourceReference: string | null; sortOrder: number; calcMemory: string; takeoff?: import("@/lib/levantamento").OrigemPiso; productId?: string;
  /** Só na etapa: soma dos itens filhos. */
  subtotalCents?: number; costSubtotalCents?: number; itemCount?: number;
};

const tipoDeCusto = (valor: string): TipoDeCusto => (TIPOS_DE_CUSTO as readonly string[]).includes(valor) ? valor as TipoDeCusto : "servico";

/**
 * Linhas na ordem de leitura: cada etapa seguida dos seus itens; item sem etapa fica no
 * nível de cima, na posição do seu `sort_order`. A etapa não tem valor próprio
 * (`totalCents` zero) e leva o subtotal dos filhos. Item cujo pai não é uma etapa desta
 * versão é tratado como solto.
 */
export function montarLinhas(rows: readonly ItemRow[]): ItemResposta[] {
  const grupos = new Set(rows.filter((row) => row.kind === "group").map((row) => row.id));
  const linhas = rows.map((row): ItemResposta => {
    const grupo = row.kind === "group";
    return {
      id: row.id, kind: grupo ? "group" : "item", parentItemId: !grupo && row.parent_item_id && grupos.has(row.parent_item_id) ? row.parent_item_id : null,
      code: row.code, description: row.description, unit: row.unit, quantity: row.quantity,
      unitCostCents: grupo ? 0 : row.unit_cost_cents, unitPriceCents: grupo ? 0 : row.unit_price_cents,
      totalCents: grupo ? 0 : row.total_cents, costTotalCents: grupo ? 0 : row.cost_total_cents,
      ...(row.takeoff_json ? { takeoff: JSON.parse(row.takeoff_json) } : {}), ...(row.product_id ? { productId: row.product_id } : {}),
      costType: tipoDeCusto(row.cost_type), source: row.source, sourceReference: row.source_reference, sortOrder: row.sort_order, calcMemory: row.calc_memory ?? "",
    };
  });
  const ordem = (a: ItemResposta, b: ItemResposta) => a.sortOrder - b.sortOrder || a.description.localeCompare(b.description, "pt-BR") || a.id.localeCompare(b.id);
  const saida: ItemResposta[] = [];
  for (const linha of linhas.filter((item) => item.parentItemId === null).sort(ordem)) {
    saida.push(linha);
    if (linha.kind !== "group") continue;
    const filhos = linhas.filter((item) => item.parentItemId === linha.id).sort(ordem);
    linha.subtotalCents = filhos.reduce((soma, item) => soma + item.totalCents, 0);
    linha.costSubtotalCents = filhos.reduce((soma, item) => soma + item.costTotalCents, 0);
    linha.itemCount = filhos.length;
    saida.push(...filhos);
  }
  return saida;
}

/** Itens de uma versão. Quem chama já conferiu que a versão é da empresa da sessão. */
export async function carregarLinhas(db: D1Database, budgetId: string) {
  const result = await db.prepare(`${itemSelect} WHERE budget_version_id = ?1 ORDER BY sort_order, description LIMIT ${LIMITE_DE_LINHAS + 1}`).bind(budgetId).all<ItemRow>();
  return montarLinhas(result.results);
}

export type VersaoDoOrcamento = { id: string; status: string; bdi_percent: number; margin_percent: number };

/** Versão da empresa da sessão, ou `null` — outra empresa nunca enxerga. */
export function versaoDaEmpresa(db: D1Database, budgetId: string, organizationId: string) {
  return db.prepare("SELECT id, status, bdi_percent, margin_percent FROM budget_versions WHERE id = ?1 AND organization_id = ?2").bind(budgetId, organizationId).first<VersaoDoOrcamento>();
}
