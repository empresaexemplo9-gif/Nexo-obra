import type { OrganizationContext } from "@/lib/server/backend";
import { montarPainel, type PainelEntrada } from "@/lib/painel";
import { usageDayKey } from "@/lib/server/usage";

// Carrega da empresa da sessão só as linhas que a pessoa pode ler e entrega ao cálculo
// puro de `lib/painel.ts`. Cada consulta tem teto: passou dele, o bloco avisa `truncado`
// em vez de calcular indicador sobre lista cortada sem dizer.
const TETO = 5000;

/** Qualquer formato de data do banco → dia civil no fuso da empresa. */
export function diaCivil(valor: unknown, fuso: string): string | null {
  if (valor === null || valor === undefined || valor === "") return null;
  if (typeof valor === "number") return Number.isFinite(valor) ? usageDayKey(valor, fuso) : null;
  const texto = String(valor);
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
  // CURRENT_TIMESTAMP do SQLite vem em UTC sem marca de fuso.
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(texto) ? `${texto.replace(" ", "T")}Z` : texto;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? usageDayKey(ms, fuso) : null;
}

export async function carregarPainel(context: OrganizationContext, opcoes: { desde: string; ate: string; projectId: string | null; memberId: string | null; agora?: number }) {
  const { db, organization } = context;
  const fuso = organization.timezone;
  const pode = (modulo: Parameters<typeof lerModulo>[1]) => lerModulo(context, modulo);
  const dia = (valor: unknown) => diaCivil(valor, fuso);
  const truncado: string[] = [];
  async function linhas<T>(nome: string, sql: string): Promise<T[]> {
    const resultado = await db.prepare(`${sql} LIMIT ${TETO + 1}`).bind(organization.id).all<T>();
    if (resultado.results.length > TETO) { truncado.push(nome); return resultado.results.slice(0, TETO); }
    return resultado.results;
  }

  const entrada: PainelEntrada = {
    hoje: usageDayKey(opcoes.agora ?? Date.now(), fuso), desde: opcoes.desde, ate: opcoes.ate,
    filtro: { projectId: opcoes.projectId, memberId: opcoes.memberId },
    projetos: null, tarefas: null, oportunidades: null, propostas: null, orcamentos: null, compras: null, cobrancas: null,
  };

  if (pode("projects")) {
    const rows = await linhas<{ id: string; code: string; name: string; kind: string; status: string; progress_percent: number; start_date: string | null; target_date: string | null; budget_cents: number; owner_member_id: string | null }>("projetos",
      "SELECT id, code, name, kind, status, progress_percent, start_date, target_date, budget_cents, owner_member_id FROM projects WHERE organization_id = ?1 AND status != 'archived' ORDER BY updated_at DESC");
    entrada.projetos = rows.map((row) => ({ id: row.id, code: row.code, name: row.name, kind: row.kind, status: row.status, progressPercent: Number(row.progress_percent ?? 0), startDate: dia(row.start_date), targetDate: dia(row.target_date), budgetCents: Number(row.budget_cents ?? 0), ownerMemberId: row.owner_member_id }));
  }
  if (pode("tasks") || pode("schedule")) {
    const rows = await linhas<{ id: string; title: string; status: string; priority: string; project_id: string | null; assignee_member_id: string | null; due_at: unknown; completed_at: unknown }>("tarefas",
      "SELECT id, title, status, priority, project_id, assignee_member_id, due_at, completed_at FROM tasks WHERE organization_id = ?1 ORDER BY updated_at DESC");
    entrada.tarefas = rows.map((row) => ({ id: row.id, title: row.title, status: row.status, priority: row.priority, projectId: row.project_id, assigneeMemberId: row.assignee_member_id, dueDay: dia(row.due_at), completedDay: dia(row.completed_at) }));
  }
  if (pode("crm")) {
    const rows = await linhas<{ id: string; title: string; stage: string; estimated_value_cents: number; probability_percent: number; owner_member_id: string | null; created_at: unknown; updated_at: unknown; next_action_at: unknown }>("oportunidades",
      "SELECT id, title, stage, estimated_value_cents, probability_percent, owner_member_id, created_at, updated_at, next_action_at FROM crm_opportunities WHERE organization_id = ?1 ORDER BY updated_at DESC");
    entrada.oportunidades = rows.map((row) => ({ id: row.id, title: row.title, stage: row.stage, valueCents: Number(row.estimated_value_cents ?? 0), probabilityPercent: Number(row.probability_percent ?? 0), ownerMemberId: row.owner_member_id, createdDay: dia(row.created_at), updatedDay: dia(row.updated_at), nextActionDay: dia(row.next_action_at) }));
  }
  if (pode("budgets")) {
    const propostas = await linhas<{ id: string; code: string; title: string; status: string; total_cents: number; project_id: string | null; sent_at: number | null; issued_at: number | null; accepted_at: number | null; validity_days: number; first_viewed_at: number | null }>("propostas",
      "SELECT id, code, title, status, total_cents, project_id, sent_at, issued_at, accepted_at, validity_days, first_viewed_at FROM proposals WHERE organization_id = ?1 ORDER BY updated_at DESC");
    entrada.propostas = propostas.map((row) => ({
      id: row.id, code: row.code, title: row.title, status: row.status, totalCents: Number(row.total_cents ?? 0), projectId: row.project_id,
      sentDay: dia(row.sent_at), acceptedDay: dia(row.accepted_at), viewed: row.first_viewed_at !== null,
      validUntilDay: row.issued_at ? dia(Number(row.issued_at) + Number(row.validity_days ?? 0) * 86_400_000) : null,
    }));
    const orcamentos = await linhas<{ id: string; code: string; version: number; project_id: string | null; status: string; direct_cost_cents: number; total_cents: number; approved_at: unknown }>("orçamentos",
      "SELECT id, code, version, project_id, status, direct_cost_cents, total_cents, approved_at FROM budget_versions WHERE organization_id = ?1 ORDER BY updated_at DESC");
    entrada.orcamentos = orcamentos.map((row) => ({ id: row.id, code: row.code, version: Number(row.version), projectId: row.project_id, status: row.status, directCostCents: Number(row.direct_cost_cents ?? 0), totalCents: Number(row.total_cents ?? 0), approvedDay: dia(row.approved_at) }));
  }
  if (pode("purchases")) {
    const rows = await linhas<{ id: string; number: number; title: string; project_id: string | null; status: string; purchased_total_cents: number | null; ordered_at: unknown; expected_delivery_date: unknown; needed_by: unknown }>("compras",
      "SELECT id, number, title, project_id, status, purchased_total_cents, ordered_at, expected_delivery_date, needed_by FROM purchase_requests WHERE organization_id = ?1 AND status != 'cancelado' ORDER BY updated_at DESC");
    entrada.compras = rows.map((row) => ({ id: row.id, number: Number(row.number), title: row.title, projectId: row.project_id, status: row.status, purchasedTotalCents: row.purchased_total_cents === null ? null : Number(row.purchased_total_cents), orderedDay: dia(row.ordered_at), expectedDeliveryDay: dia(row.expected_delivery_date), neededBy: dia(row.needed_by) }));
  }
  if (pode("finance")) {
    const rows = await linhas<{ id: string; project_id: string; status: string; amount_cents: number; due_date: string; created_at: unknown; description: string }>("cobranças",
      "SELECT id, project_id, status, amount_cents, due_date, created_at, description FROM financial_charge_requests WHERE organization_id = ?1 ORDER BY created_at DESC");
    entrada.cobrancas = rows.map((row) => ({ id: row.id, projectId: row.project_id, status: String(row.status).toLowerCase(), amountCents: Number(row.amount_cents ?? 0), dueDay: dia(row.due_date) ?? row.due_date, createdDay: dia(row.created_at), description: row.description }));
  }

  return { ...montarPainel(entrada), truncado };
}

function lerModulo(context: OrganizationContext, modulo: "projects" | "tasks" | "schedule" | "crm" | "budgets" | "purchases" | "finance") {
  return context.member.role === "superadmin" || Boolean(context.member.permissions[modulo]?.view);
}
