import { z } from "zod";

import { ApiError, apiRoute, jsonBody, requireModulePermission, requireOrganizationContext, validationError } from "@/lib/server/backend";
import { apontaPorOutros, veTodosOsApontamentos } from "@/lib/server/apontamentos";
import { usageDayKey } from "@/lib/server/usage";

export const dynamic = "force-dynamic";

// Apontamento de horas: quanto tempo cada pessoa trabalhou em qual tarefa ou obra, por
// dia. Cada um aponta as próprias horas; quem edita a Equipe aponta e vê as de todos.
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const novoSchema = z.object({
  date: dia,
  minutes: z.number().int().min(1).max(1440),
  taskId: z.string().trim().min(1).max(80).nullable().optional(),
  projectId: z.string().trim().min(1).max(80).nullable().optional(),
  memberId: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().max(300).default(""),
}).strict().refine((valor) => valor.taskId || valor.projectId, { message: "Informe a tarefa ou a obra.", path: ["taskId"] });
const filtroSchema = z.object({ desde: dia.optional(), ate: dia.optional(), projectId: z.string().max(80).optional(), memberId: z.string().max(120).optional() });

type Linha = { id: string; member_id: string; member_name: string | null; task_id: string | null; task_title: string | null; project_id: string | null; project_name: string | null; started_at: string; minutes: number; note: string };
const resposta = (linha: Linha) => ({ id: linha.id, memberId: linha.member_id, memberName: linha.member_name ?? "Pessoa removida", taskId: linha.task_id, taskTitle: linha.task_title, projectId: linha.project_id, projectName: linha.project_name, date: linha.started_at.slice(0, 10), minutes: Number(linha.minutes), note: linha.note });

export async function GET(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "tasks", "view");
    const parsed = filtroSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const hoje = usageDayKey(Date.now(), context.organization.timezone);
    const ate = parsed.data.ate ?? hoje;
    const desde = parsed.data.desde ?? new Date(Date.parse(`${ate}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
    // Sem leitura da Equipe, a pessoa só enxerga as próprias horas — qualquer que seja o filtro pedido.
    const membro = veTodosOsApontamentos(context) ? parsed.data.memberId ?? null : context.member.id;
    const onde = "e.organization_id = ?1 AND substr(e.started_at, 1, 10) BETWEEN ?2 AND ?3 AND (?4 IS NULL OR e.member_id = ?4) AND (?5 IS NULL OR e.project_id = ?5)";
    const valores = [context.organization.id, desde, ate, membro, parsed.data.projectId ?? null];
    const [linhas, porMembro, porProjeto] = await Promise.all([
      context.db.prepare(`SELECT e.id, e.member_id, m.name AS member_name, e.task_id, t.title AS task_title, e.project_id, p.name AS project_name, e.started_at, e.minutes, e.note
        FROM time_entries e LEFT JOIN members m ON m.id = e.member_id AND m.organization_id = e.organization_id
        LEFT JOIN tasks t ON t.id = e.task_id AND t.organization_id = e.organization_id
        LEFT JOIN projects p ON p.id = e.project_id AND p.organization_id = e.organization_id
        WHERE ${onde} ORDER BY e.started_at DESC, e.created_at DESC LIMIT 500`).bind(...valores).all<Linha>(),
      context.db.prepare(`SELECT e.member_id AS id, SUM(e.minutes) AS minutes FROM time_entries e WHERE ${onde} GROUP BY e.member_id`).bind(...valores).all<{ id: string; minutes: number }>(),
      context.db.prepare(`SELECT e.project_id AS id, p.name AS name, SUM(e.minutes) AS minutes FROM time_entries e LEFT JOIN projects p ON p.id = e.project_id AND p.organization_id = e.organization_id WHERE ${onde} GROUP BY e.project_id ORDER BY minutes DESC`).bind(...valores).all<{ id: string | null; name: string | null; minutes: number }>(),
    ]);
    return Response.json({
      entries: linhas.results.map(resposta), desde, ate, onlyOwn: !veTodosOsApontamentos(context), currentMemberId: context.member.id || null,
      // Os totais vêm somados no banco, sobre o período inteiro — a lista é que corta em 500.
      totals: { byMember: porMembro.results.map((l) => ({ memberId: l.id, minutes: Number(l.minutes) })), byProject: porProjeto.results.map((l) => ({ projectId: l.id, projectName: l.name, minutes: Number(l.minutes) })) },
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

export async function POST(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "tasks", "edit");
    const parsed = novoSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const dados = parsed.data;
    const org = context.organization.id;
    const hoje = usageDayKey(Date.now(), context.organization.timezone);
    if (dados.date > hoje) throw validationError({ date: ["Não dá para apontar horas de um dia que ainda não chegou."] });

    const memberId = dados.memberId ?? context.member.id;
    if (!memberId) throw new ApiError(409, "member_required", "Informe de quem são as horas: o superadministrador não tem cadastro na equipe.");
    if (memberId !== context.member.id && !apontaPorOutros(context)) throw new ApiError(403, "module_permission_denied", "Você só pode apontar as suas próprias horas.");
    const membro = await context.db.prepare("SELECT id FROM members WHERE id = ?1 AND organization_id = ?2 AND active = 1").bind(memberId, org).first();
    if (!membro) throw new ApiError(404, "not_found", "Pessoa não encontrada na equipe desta empresa.");

    let projectId = dados.projectId ?? null;
    if (dados.taskId) {
      const tarefa = await context.db.prepare("SELECT id, project_id FROM tasks WHERE id = ?1 AND organization_id = ?2").bind(dados.taskId, org).first<{ id: string; project_id: string | null }>();
      if (!tarefa) throw new ApiError(404, "not_found", "Tarefa não encontrada.");
      // A obra do apontamento é a da tarefa: as duas não podem divergir.
      projectId = tarefa.project_id;
    } else if (projectId) {
      const projeto = await context.db.prepare("SELECT id FROM projects WHERE id = ?1 AND organization_id = ?2").bind(projectId, org).first();
      if (!projeto) throw new ApiError(404, "not_found", "Projeto ou obra não encontrado.");
    }

    const id = crypto.randomUUID();
    // O dia de uma pessoa não passa de 24 horas: a conferência é a própria gravação.
    const resultado = await context.db.batch([
      context.db.prepare(`INSERT INTO time_entries (id, organization_id, task_id, project_id, member_id, started_at, ended_at, minutes, note, created_at)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, CURRENT_TIMESTAMP
        WHERE (SELECT COALESCE(SUM(minutes), 0) FROM time_entries WHERE organization_id = ?2 AND member_id = ?5 AND substr(started_at, 1, 10) = ?6) + ?7 <= 1440`)
        .bind(id, org, dados.taskId ?? null, projectId, memberId, dados.date, dados.minutes, dados.note),
      // O rastro só entra se o apontamento entrou.
      context.db.prepare(`INSERT INTO audit_events (id, organization_id, actor_user_id, action, entity_type, entity_id, metadata_json, created_at)
        SELECT ?1, ?2, ?3, 'time_entry.created', 'time_entry', ?4, ?5, ?6 WHERE changes() = 1`)
        .bind(crypto.randomUUID(), org, context.member.externalUserId, id, JSON.stringify({ memberId, taskId: dados.taskId ?? null, projectId, date: dados.date, minutes: dados.minutes }), Date.now()),
    ]);
    if (!resultado[0]?.meta?.changes) throw new ApiError(409, "day_overflow", "Com este apontamento o dia passaria de 24 horas. Confira o que já foi lançado nesta data.");
    return Response.json({ id, memberId, taskId: dados.taskId ?? null, projectId, date: dados.date, minutes: dados.minutes, note: dados.note }, { status: 201 });
  });
}
