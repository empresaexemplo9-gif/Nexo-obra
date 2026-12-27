import {
  apiRoute,
  ensureFound,
  requireModulePermission,
  requireOrganizationContext,
  isPlatformSuperAdmin,
} from "@/lib/server/backend";
import { usageDayKey } from "@/lib/server/usage";
import { blocos, type Ponto, type Semana } from "@/lib/semana";
import { rotuloStatus, type StatusCompra } from "@/lib/compras";
import { portalStatusLabels } from "@/lib/portal";
import { situacoes, type RegistroVistoria } from "@/lib/vistorias";

const shift = (d: string, n: number) =>
  new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
export async function GET(req: Request, route: { params: Promise<{ projectId: string }> }) {
  return apiRoute(async () => {
    const c = await requireOrganizationContext(req);
    requireModulePermission(c, "projects", "view");
    const { db, organization: o, member: m } = c;
    const { projectId } = await route.params;
    const project = ensureFound(
      await db
        .prepare("SELECT name FROM projects WHERE organization_id=?1 AND id=?2")
        .bind(o.id, projectId)
        .first<{ name: string }>(),
      "Projeto",
    );
    const can = (module: "tasks" | "diary" | "purchases" | "portal") =>
      isPlatformSuperAdmin(c) || (o.enabledTools.includes(module) && m.permissions[module].view);
    const today = usageDayKey(Date.now(), o.timezone),
      from = shift(today, -6),
      next = shift(today, 7);
    function day(date: string | null) {
      if (!date || date.length === 10) return date;
      const ms = Date.parse(date.includes("T") ? date : date.replace(" ", "T") + "Z");
      return Number.isFinite(ms) ? usageDayKey(ms, o.timezone) : null;
    }
    const inWeek = (d: string | null) => !!d && d >= from && d <= today;
    const pending = (d: string | null) => (!d ? blocos[5] : d < today ? blocos[2] : d <= next ? blocos[4] : blocos[3]);
    const rows: Ponto[] = [],
      gaps: string[] = [];
    async function query<T>(sql: string, ...params: string[]) {
      return (
        await db
          .prepare(sql)
          .bind(o.id, projectId, ...params)
          .all<T>()
      ).results;
    }
    const progress = await query<{
      id: string;
      measured_on: string;
      name: string;
      percent: number;
      note: string;
      author_name: string;
    }>(
      `SELECT p.id,p.measured_on,p.percent,p.note,p.author_name,s.name FROM project_measurements p
       JOIN project_stages s ON s.id=p.stage_id AND s.organization_id=p.organization_id AND s.project_id=p.project_id
       WHERE p.organization_id=?1 AND p.project_id=?2 AND p.measured_on BETWEEN ?3 AND ?4`,
      from,
      today,
    );
    if (!progress.length) gaps.push("Sem medição de avanço no período.");
    for (const p of progress) {
      const title = `${p.name} · ${p.percent}% medido`;
      rows.push({
        group: blocos[0],
        source: "Medição",
        id: p.id,
        title,
        date: p.measured_on,
        responsible: p.author_name,
        description: p.note || "Sem observações.",
        action: "Conferir avanço da etapa.",
        clientText: title + " em " + p.measured_on,
      });
    }
    if (can("diary")) {
      const entries = await query<{
        id: string;
        entry_date: string;
        summary: string;
        blockers: string;
        author_name: string;
        revision: number;
      }>(
        "SELECT id,entry_date,summary,blockers,author_name,revision FROM site_diary_entries WHERE organization_id=?1 AND project_id=?2 AND entry_date BETWEEN ?3 AND ?4",
        from,
        today,
      );
      if (!entries.length) gaps.push("Nenhum registro de Diário no período.");
      for (const e of entries)
        rows.push({
          group: blocos[1],
          source: "Diário",
          id: e.id,
          entryId: e.id,
          title: e.blockers || e.summary,
          date: e.entry_date,
          responsible: e.author_name,
          description: `Rev. ${e.revision} · ${e.summary}`,
          action: e.blockers ? "Definir como remover o impedimento." : "Conferir registro e fotos.",
        });
      const checks = await query<{ id: string; entry_id: string; record_json: string }>(
        "SELECT id,entry_id,record_json FROM inspections WHERE organization_id=?1 AND project_id=?2 AND closed_at IS NULL",
      );
      for (const i of checks) {
        const f = JSON.parse(i.record_json) as RegistroVistoria["record"];
        rows.push({
          group: pending(f.due),
          source: "Vistoria",
          id: i.id,
          entryId: i.entry_id,
          title: `${f.room} · ${f.subject} · ${situacoes[f.status]}`,
          date: f.due,
          responsible: f.responsible,
          description: `${f.date} · ${f.measured ?? "—"} ${f.unit} · ${f.reference || "Falta a referência"} ${f.page}`,
          action:
            f.status === "unknown"
              ? "Completar evidências e medir novamente."
              : "Revisar divergência e anexar evidência.",
        });
      }
    }
    if (can("tasks")) {
      const tasks = await query<{
        id: string;
        title: string;
        description: string;
        status: string;
        due_at: string | null;
        completed_at: string | null;
        name: string | null;
      }>(
        `SELECT t.id,t.title,t.description,t.status,t.due_at,t.completed_at,m.name FROM tasks t
        LEFT JOIN members m ON m.id=t.assignee_member_id AND m.organization_id=t.organization_id
        WHERE t.organization_id=?1 AND t.project_id=?2 AND (t.status<>'done' OR t.completed_at>=?3)`,
        shift(from, -1),
      );
      for (const t of tasks) {
        const done = t.status === "done",
          date = day(done ? t.completed_at : t.due_at);
        if (done ? !inWeek(date) : date && date > next && t.status !== "blocked" && t.name) continue;
        rows.push({
          group: done ? blocos[0] : t.status === "blocked" && (!date || date >= today) ? blocos[3] : pending(date),
          source: "Tarefa",
          id: t.id,
          title: t.title,
          date,
          responsible: t.name || "Sem responsável",
          description: t.description || "Sem descrição.",
          action: done
            ? "Concluída."
            : !t.name
              ? "Definir responsável."
              : !date
                ? "Definir prazo."
                : t.status === "blocked"
                  ? "Tratar bloqueio."
                  : "Confirmar prazo e execução.",
        });
      }
    }
    if (can("purchases")) {
      const orders = await query<{
        id: string;
        title: string;
        number: number;
        status: StatusCompra;
        needed_by: string | null;
        expected_delivery_date: string | null;
        delivered_at: string | null;
        created_by_name: string;
        ordered_at: string | null;
      }>(
        "SELECT id,title,number,status,needed_by,expected_delivery_date,delivered_at,created_by_name,ordered_at FROM purchase_requests WHERE organization_id=?1 AND project_id=?2 AND status<>'cancelado'",
      );
      for (const p of orders) {
        const done = p.status === "entregue",
          date = done ? day(p.delivered_at) : p.expected_delivery_date || p.needed_by;
        const base = {
          source: "Compra" as const,
          id: p.id,
          title: `Pedido ${p.number} · ${p.title}`,
          responsible: p.created_by_name,
          description: `${rotuloStatus[p.status]} · Necessidade ${p.needed_by || "não definida"} · Previsão ${p.expected_delivery_date || "não definida"}`,
        };
        if (inWeek(day(p.ordered_at)))
          rows.push({ ...base, group: blocos[0], date: day(p.ordered_at), action: "Compra confirmada." });
        if (done ? !inWeek(date) : date && date > next && (!p.needed_by || p.needed_by > next)) continue;
        const delayed = !done && !!p.needed_by && p.needed_by < today;
        rows.push({
          ...base,
          group: done ? blocos[0] : delayed ? blocos[2] : pending(date),
          date: delayed ? p.needed_by : date,
          action: done
            ? "Entrega concluída."
            : !date
              ? "Definir data de entrega."
              : "Confirmar saldo e entrega com o fornecedor.",
        });
      }
    }
    if (can("portal")) {
      const decisions = await query<{
        id: string;
        title: string;
        status: keyof typeof portalStatusLabels;
        due_date: string | null;
        updated_at: string;
        name: string;
        body: string;
      }>(
        `SELECT i.id,i.title,i.body,i.status,i.due_date,i.updated_at,a.name FROM client_portal_items i JOIN client_portal_access a ON a.id=i.access_id AND a.organization_id=i.organization_id AND a.project_id=i.project_id
        WHERE i.organization_id=?1 AND i.project_id=?2 AND i.kind='approval' AND i.status<>'withdrawn' AND a.status<>'revoked'`,
      );
      for (const i of decisions) {
        const open = i.status === "open",
          date = open ? i.due_date : day(i.updated_at);
        if (!open && !inWeek(date)) continue;
        rows.push({
          group: open && date && date < today ? blocos[2] : blocos[3],
          source: "Aprovação",
          id: i.id,
          title: i.title,
          date,
          responsible: i.name,
          description: i.body,
          action: portalStatusLabels[i.status],
        });
      }
    }
    rows.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const data: Semana = {
      today,
      from,
      next,
      project: project.name,
      rows,
      gaps,
      canPublish: can("portal") && (isPlatformSuperAdmin(c) || m.permissions.portal.edit),
      canReadDiary: can("diary"),
    };
    return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
  });
}
