import { cpmPorProjeto } from "@/lib/cronograma-cpm";
import { apiRoute, requireModulePermission, requireOrganizationContext } from "@/lib/server/backend";
import { taskSelect, type TaskRow } from "@/lib/server/tasks-records";

export const dynamic = "force-dynamic";

const LIMITE = 200;

// Schedule readers receive planning fields without gaining task editing or descriptions.
export async function GET(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "schedule", "view");
    // Tarefa sem prazo vai para o fim: o que tem data é o que o cronograma precisa mostrar primeiro.
    const { results } = await context.db.prepare(`${taskSelect} WHERE t.organization_id = ?1 ORDER BY t.due_at IS NULL, t.due_at, t.updated_at DESC LIMIT ${LIMITE + 1}`)
      .bind(context.organization.id).all<TaskRow>();
    const rows = results.slice(0, LIMITE);

    // O caminho crítico é de cada projeto e precisa da rede inteira dele, não só das
    // tarefas que couberam na lista.
    const projetos = [...new Set(rows.map((row) => row.project_id))];
    const rede: { id: string; project_id: string; parent_task_id: string | null; starts_at: string | null; due_at: string | null; estimated_minutes: number }[] = [];
    for (let inicio = 0; inicio < projetos.length; inicio += 50) {
      const lote = projetos.slice(inicio, inicio + 50);
      const { results: tarefas } = await context.db.prepare(
        `SELECT id, project_id, parent_task_id, starts_at, due_at, estimated_minutes FROM tasks
         WHERE organization_id = ?1 AND project_id IN (${lote.map((_, indice) => `?${indice + 2}`).join(", ")}) LIMIT 5000`,
      ).bind(context.organization.id, ...lote).all<typeof rede[number]>();
      rede.push(...tarefas);
    }
    const cpm = cpmPorProjeto(rede.map((tarefa) => ({
      id: tarefa.id, projectId: tarefa.project_id, parentTaskId: tarefa.parent_task_id,
      startsAt: tarefa.starts_at, dueAt: tarefa.due_at, estimatedMinutes: Number(tarefa.estimated_minutes) || 0,
    })), { timeZone: context.organization.timezone });

    return Response.json({
      tasks: rows.map((row) => {
        const calculo = cpm.tasks.get(row.id);
        return {
          id: row.id, projectId: row.project_id, projectName: row.project_name, title: row.title,
          status: row.status, priority: row.priority, assigneeName: row.assignee_name,
          parentTaskId: row.parent_task_id, startsAt: row.starts_at, dueAt: row.due_at,
          estimatedMinutes: row.estimated_minutes,
          critical: calculo?.critical ?? false, slackDays: calculo?.slackDays ?? null,
          earlyStart: calculo?.earlyStart ?? null, earlyFinish: calculo?.earlyFinish ?? null,
          lateStart: calculo?.lateStart ?? null, lateFinish: calculo?.lateFinish ?? null,
          durationDays: calculo?.durationDays ?? null, durationSource: calculo?.durationSource ?? null,
        };
      }),
      // Término calculado de cada projeto da lista e se há ciclo de dependência nele.
      projects: projetos.map((id) => cpm.projects.get(id)).filter(Boolean),
      truncated: results.length > LIMITE,
    });
  });
}
