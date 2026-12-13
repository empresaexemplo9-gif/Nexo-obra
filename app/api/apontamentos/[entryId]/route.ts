import { ApiError, apiRoute, auditStatement, requireModulePermission, requireOrganizationContext } from "@/lib/server/backend";
import { apontaPorOutros } from "@/lib/server/apontamentos";

export const dynamic = "force-dynamic";

// Cada pessoa apaga o próprio apontamento; quem edita a Equipe apaga o de qualquer um.
export async function DELETE(request: Request, route: { params: Promise<{ entryId: string }> }) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "tasks", "edit");
    const { entryId } = await route.params;
    const linha = await context.db.prepare("SELECT id, member_id, minutes, started_at FROM time_entries WHERE id = ?1 AND organization_id = ?2")
      .bind(entryId, context.organization.id).first<{ id: string; member_id: string; minutes: number; started_at: string }>();
    if (!linha) throw new ApiError(404, "not_found", "Apontamento não encontrado.");
    if (linha.member_id !== context.member.id && !apontaPorOutros(context)) throw new ApiError(403, "module_permission_denied", "Você só pode apagar os seus próprios apontamentos.");
    await context.db.batch([
      context.db.prepare("DELETE FROM time_entries WHERE id = ?1 AND organization_id = ?2").bind(entryId, context.organization.id),
      auditStatement(context, "time_entry.deleted", "time_entry", entryId, { memberId: linha.member_id, date: linha.started_at.slice(0, 10), minutes: linha.minutes }),
    ]);
    return new Response(null, { status: 204 });
  });
}
