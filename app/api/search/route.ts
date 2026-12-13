import { apiRoute, requireOrganizationContext, type OrganizationContext } from "@/lib/server/backend";
import type { PermissionModule } from "@/lib/permissions";

export const dynamic = "force-dynamic";

// Busca em toda a empresa da sessão. Cada tipo de registro só é consultado se a pessoa
// pode ler o módulo dono dele — o que ela não abriria na tela não aparece na busca.
export type ResultadoDaBusca = {
  tipo: "cliente" | "projeto" | "obra" | "tarefa" | "oportunidade" | "orcamento" | "proposta" | "compra" | "fornecedor" | "arquivo";
  id: string; titulo: string; detalhe: string;
  /** Módulo que abre o registro; `projectId` quando há central da obra para abrir. */
  modulo: string; projectId: string | null;
};

const POR_TIPO = 6;
const pode = (context: OrganizationContext, modulo: PermissionModule) => context.member.role === "superadmin" || Boolean(context.member.permissions[modulo]?.view);
const ligada = (context: OrganizationContext, ferramenta: string) => context.member.role === "superadmin" || (context.organization.enabledTools as string[]).includes(ferramenta);

export async function GET(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    const termo = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 80);
    if (termo.length < 2) return Response.json({ resultados: [], termo });
    // `%` e `_` digitados são texto, não curinga.
    const padrao = `%${termo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const org = context.organization.id;
    const db = context.db;
    const buscar = <T>(sql: string) => db.prepare(`${sql} LIMIT ${POR_TIPO}`).bind(org, padrao).all<T>().then((r) => r.results);
    const resultados: ResultadoDaBusca[] = [];
    const tarefas: Promise<void>[] = [];
    const junta = <T>(permitido: boolean, sql: string, montar: (linha: T) => ResultadoDaBusca) => {
      if (permitido) tarefas.push(buscar<T>(sql).then((linhas) => { resultados.push(...linhas.map(montar)); }));
    };

    junta<{ id: string; code: string; name: string; kind: string; status: string }>(pode(context, "projects"),
      "SELECT id, code, name, kind, status FROM projects WHERE organization_id = ?1 AND (name LIKE ?2 ESCAPE '\\' OR code LIKE ?2 ESCAPE '\\') ORDER BY updated_at DESC",
      (l) => ({ tipo: l.kind === "work" ? "obra" : "projeto", id: l.id, titulo: l.name, detalhe: l.code, modulo: l.kind === "work" ? "works" : "projects", projectId: l.id }));
    junta<{ id: string; name: string; email: string | null; document: string | null }>(pode(context, "crm"),
      "SELECT id, name, email, document FROM clients WHERE organization_id = ?1 AND (name LIKE ?2 ESCAPE '\\' OR email LIKE ?2 ESCAPE '\\' OR document LIKE ?2 ESCAPE '\\' OR phone LIKE ?2 ESCAPE '\\') ORDER BY name",
      (l) => ({ tipo: "cliente", id: l.id, titulo: l.name, detalhe: l.email ?? l.document ?? "Cliente", modulo: "crm", projectId: null }));
    junta<{ id: string; title: string; stage: string }>(pode(context, "crm"),
      "SELECT id, title, stage FROM crm_opportunities WHERE organization_id = ?1 AND title LIKE ?2 ESCAPE '\\' ORDER BY updated_at DESC",
      (l) => ({ tipo: "oportunidade", id: l.id, titulo: l.title, detalhe: "Oportunidade no funil", modulo: "crm", projectId: null }));
    junta<{ id: string; title: string; status: string; project_id: string | null; project_name: string | null }>(pode(context, "tasks"),
      "SELECT t.id, t.title, t.status, t.project_id, p.name AS project_name FROM tasks t LEFT JOIN projects p ON p.id = t.project_id AND p.organization_id = t.organization_id WHERE t.organization_id = ?1 AND t.title LIKE ?2 ESCAPE '\\' ORDER BY t.status = 'done', t.updated_at DESC",
      (l) => ({ tipo: "tarefa", id: l.id, titulo: l.title, detalhe: l.project_name ?? "Sem projeto", modulo: "tasks", projectId: l.project_id }));
    junta<{ id: string; code: string; version: number; status: string; project_id: string | null; project_name: string | null }>(pode(context, "budgets") && ligada(context, "budgets"),
      "SELECT b.id, b.code, b.version, b.status, b.project_id, p.name AS project_name FROM budget_versions b LEFT JOIN projects p ON p.id = b.project_id AND p.organization_id = b.organization_id WHERE b.organization_id = ?1 AND (b.code LIKE ?2 ESCAPE '\\' OR p.name LIKE ?2 ESCAPE '\\') ORDER BY b.updated_at DESC",
      (l) => ({ tipo: "orcamento", id: l.id, titulo: `${l.code} · v${l.version}`, detalhe: l.project_name ?? "Orçamento", modulo: "budgets", projectId: l.project_id }));
    junta<{ id: string; code: string; title: string; recipient_name: string; project_id: string | null }>(pode(context, "budgets") && ligada(context, "proposals"),
      "SELECT id, code, title, recipient_name, project_id FROM proposals WHERE organization_id = ?1 AND (code LIKE ?2 ESCAPE '\\' OR title LIKE ?2 ESCAPE '\\' OR recipient_name LIKE ?2 ESCAPE '\\') ORDER BY updated_at DESC",
      (l) => ({ tipo: "proposta", id: l.id, titulo: l.title, detalhe: [l.code, l.recipient_name].filter(Boolean).join(" · "), modulo: "proposals", projectId: l.project_id }));
    junta<{ id: string; number: number; title: string; project_id: string | null }>(pode(context, "purchases"),
      "SELECT id, number, title, project_id FROM purchase_requests WHERE organization_id = ?1 AND (title LIKE ?2 ESCAPE '\\' OR order_number LIKE ?2 ESCAPE '\\') ORDER BY updated_at DESC",
      (l) => ({ tipo: "compra", id: l.id, titulo: l.title, detalhe: `Pedido nº ${l.number}`, modulo: "purchases", projectId: l.project_id }));
    junta<{ id: string; name: string; city: string; uf: string }>(pode(context, "purchases"),
      "SELECT id, name, city, uf FROM suppliers WHERE organization_id = ?1 AND (name LIKE ?2 ESCAPE '\\' OR document LIKE ?2 ESCAPE '\\' OR categories LIKE ?2 ESCAPE '\\') ORDER BY name",
      (l) => ({ tipo: "fornecedor", id: l.id, titulo: l.name, detalhe: [l.city, l.uf].filter(Boolean).join("/") || "Fornecedor", modulo: "purchases", projectId: null }));
    junta<{ id: string; name: string; project_id: string | null }>(pode(context, "studio") && ligada(context, "prancheta"),
      "SELECT id, name, project_id FROM org_files WHERE organization_id = ?1 AND status = 'ready' AND in_library = 1 AND name LIKE ?2 ESCAPE '\\' ORDER BY created_at DESC",
      (l) => ({ tipo: "arquivo", id: l.id, titulo: l.name, detalhe: "Arquivo da Prancheta", modulo: "prancheta", projectId: l.project_id }));

    await Promise.all(tarefas);
    const ordem = ["obra", "projeto", "cliente", "oportunidade", "tarefa", "orcamento", "proposta", "compra", "fornecedor", "arquivo"];
    resultados.sort((a, b) => ordem.indexOf(a.tipo) - ordem.indexOf(b.tipo));
    return Response.json({ resultados, termo }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
