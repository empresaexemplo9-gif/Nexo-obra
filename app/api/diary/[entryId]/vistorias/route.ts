import {
  ApiError,
  apiRoute,
  auditStatement,
  requireFerramenta,
  requireModulePermission,
  isPlatformSuperAdmin,
  jsonBody,
  validationError,
  type OrganizationContext,
} from "@/lib/server/backend";
import { diaryContext, diaryEntry, diaryJson, entryPhotos } from "@/lib/server/diary";
import { classificar, fichaSchema, revisaoSchema, type RegistroVistoria } from "@/lib/vistorias";

type Route = { params: Promise<{ entryId: string }> };
const podeCriarTarefa = (c: OrganizationContext) =>
  isPlatformSuperAdmin(c) || (c.member.permissions.tasks.edit && c.organization.enabledTools.includes("tasks"));
async function historico(c: OrganizationContext, id: string) {
  const rows = await c.db
    .prepare(
      "SELECT id,task_id,record_json,author_name,created_at,resolution_json,closed_at FROM inspections WHERE organization_id=?1 AND entry_id=?2 ORDER BY created_at DESC",
    )
    .bind(c.organization.id, id)
    .all<Omit<RegistroVistoria, "record" | "resolution"> & { record_json: string; resolution_json: string | null }>();
  return rows.results.map(({ record_json, resolution_json, ...row }): RegistroVistoria => ({
    ...row,
    record: JSON.parse(record_json),
    resolution: resolution_json ? JSON.parse(resolution_json) : null,
  }));
}
export async function GET(req: Request, route: Route) {
  return apiRoute(async () => {
    const c = await diaryContext(req);
    requireFerramenta(c, "diary");
    const entry = await diaryEntry(c, (await route.params).entryId);
    const canTask = podeCriarTarefa(c) && (isPlatformSuperAdmin(c) || c.member.permissions.diary.edit);
    const members = canTask
      ? (
          await c.db
            .prepare("SELECT id,name FROM members WHERE organization_id=?1 AND active=1 ORDER BY name")
            .bind(c.organization.id)
            .all()
        ).results
      : [];
    const list = await historico(c, entry.id);
    return diaryJson({
      list: list.map((row) => ({
        ...row,
        task_id: canTask ? row.task_id : null,
        record: { ...row.record, memberId: canTask ? row.record.memberId : null },
      })),
      members,
      canTask,
    });
  });
}
export async function POST(req: Request, route: Route) {
  return apiRoute(async () => {
    const c = await diaryContext(req, "edit");
    requireFerramenta(c, "diary");
    const {
      db,
      organization: { id: org },
    } = c;
    const entry = await diaryEntry(c, (await route.params).entryId);
    const parsed = fichaSchema.safeParse(await jsonBody(req));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const f = parsed.data,
      status = classificar(f);
    if (entry.revision !== f.revision) throw new ApiError(409, "stale", "O registro foi alterado. Reabra o Diário.");
    if (f.photoId && !(await entryPhotos(c, entry.id)).some((p) => p.id === f.photoId))
      throw new ApiError(400, "photo", "Selecione uma foto deste registro.");
    const batch = [];
    let taskId = null;
    if (f.memberId) {
      requireModulePermission(c, "tasks", "edit");
      requireFerramenta(c, "tasks");
      if (status === "ok" || !f.due) throw new ApiError(400, "task", "A tarefa exige uma pendência e um prazo.");
      const member = await db
        .prepare("SELECT name,external_user_id FROM members WHERE organization_id=?1 AND id=?2 AND active=1")
        .bind(org, f.memberId)
        .first<{ name: string; external_user_id: string }>();
      if (!member) throw new ApiError(400, "member", "Responsável inválido.");
      f.responsible = member.name;
      taskId = crypto.randomUUID();
      const title =
        `${status === "unknown" ? "Completar vistoria" : "Revisar divergência"} · ${f.room} · ${f.subject}`.slice(
          0,
          180,
        );
      const note = `Diário de ${entry.entry_date} · revisão ${f.revision}\nRegistre a correção na vistoria do Diário.`;
      batch.push(
        db
          .prepare(
            "INSERT INTO tasks (id,organization_id,project_id,assignee_user_id,assignee_member_id,title,description,status,priority,due_at,estimated_minutes,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,'todo','normal',?8,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
          )
          .bind(
            taskId,
            org,
            entry.project_id,
            member.external_user_id,
            f.memberId,
            title,
            note,
            f.due + "T15:00:00.000Z",
          ),
        auditStatement(c, "task.created", "task", taskId, { projectId: entry.project_id, inspectionId: f.id }),
      );
    }
    if (status !== "ok" && (!f.responsible || !f.due))
      throw new ApiError(400, "pending", "Informe responsável e prazo para a pendência.");
    const record = { ...f, date: entry.entry_date, status };
    const now = new Date().toISOString();
    batch.push(
      db
        .prepare(
          "INSERT INTO inspections(id,organization_id,project_id,entry_id,task_id,record_json,author_name,created_at,closed_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
        )
        .bind(
          f.id,
          org,
          entry.project_id,
          entry.id,
          taskId,
          JSON.stringify(record),
          c.user.displayName,
          now,
          status === "ok" ? now : null,
        ),
      auditStatement(c, "inspection.created", "inspection", f.id, { entryId: entry.id, status }),
    );
    try {
      await db.batch(batch);
    } catch (e) {
      if (/unique.*inspections/i.test(String(e)))
        throw new ApiError(409, "repeated", "Vistoria já cadastrada. Reabra o registro.");
      throw e;
    }
    return diaryJson({ id: f.id, status, taskId }, 201);
  });
}
export async function PATCH(req: Request, route: Route) {
  return apiRoute(async () => {
    const c = await diaryContext(req, "edit");
    requireFerramenta(c, "diary");
    const entry = await diaryEntry(c, (await route.params).entryId);
    const parsed = revisaoSchema.safeParse(await jsonBody(req));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const d = parsed.data;
    const current = (await historico(c, entry.id)).find((r) => r.id === d.id);
    if (!current) throw new ApiError(404, "inspection", "Vistoria não encontrada.");
    if (current.closed_at) throw new ApiError(409, "closed", "Vistoria já encerrada.");
    const photos = await entryPhotos(c, entry.id);
    const photo = photos.find((p) => p.id === d.photoId);
    if (!photo || photo.sha256 === photos.find((p) => p.id === current.record.photoId)?.sha256)
      throw new ApiError(400, "evidence", "Anexe uma foto diferente da original neste registro.");
    const now = new Date().toISOString(),
      org = c.organization.id;
    const batch = [
      c.db
        .prepare(
          "UPDATE inspections SET resolution_json=?1,closed_at=?2 WHERE id=?3 AND organization_id=?4 AND entry_id=?5 AND closed_at IS NULL",
        )
        .bind(JSON.stringify({ ...d, reviewer: c.user.displayName }), now, d.id, org, entry.id),
      c.db.prepare("SELECT CASE WHEN changes()=0 THEN abs(-9223372036854775808) ELSE 0 END"),
      auditStatement(c, "inspection.closed", "inspection", d.id, { entryId: entry.id }),
    ];
    if (current.task_id) {
      requireModulePermission(c, "tasks", "edit");
      requireFerramenta(c, "tasks");
      batch.push(
        c.db
          .prepare(
            "UPDATE tasks SET status='done',completed_at=COALESCE(completed_at,?1),updated_at=?1 WHERE organization_id=?2 AND project_id=?3 AND id=?4",
          )
          .bind(now, org, entry.project_id, current.task_id),
        auditStatement(c, "task.updated", "task", current.task_id, { inspectionId: d.id }),
      );
    }
    try {
      await c.db.batch(batch);
    } catch (e) {
      if (/integer overflow/i.test(String(e))) throw new ApiError(409, "closed", "Vistoria já encerrada.");
      throw e;
    }
    return diaryJson({ ok: true });
  });
}
