import { z } from "zod";

import { ACTIVITY_KINDS } from "@/lib/crm";
import {
  apiRoute,
  auditStatement,
  ensureFound,
  jsonBody,
  requireModulePermission,
  requireOrganizationContext,
  validationError,
  type OrganizationContext,
} from "@/lib/server/backend";
import { activityResponse, activityStatement, type ActivityRow } from "@/lib/server/crm-records";

export const dynamic = "force-dynamic";

// Histórico de relacionamento de uma oportunidade: ligações, reuniões, visitas, mensagens
// e anotações registradas pela equipe, mais as mudanças de etapa que o servidor grava
// sozinho. O autor é sempre quem está na sessão; o navegador não escolhe.

type RouteContext = { params: Promise<{ opportunityId: string }> };

const HISTORY_LIMIT = 200;

const activitySchema = z.object({
  kind: z.enum(ACTIVITY_KINDS),
  summary: z.string().trim().min(2, "Descreva o contato.").max(2000),
  occurredAt: z.string().datetime({ offset: true }).optional(),
}).strict().superRefine((value, issue) => {
  // Contato registrado é contato que já aconteceu; o que está por vir é "próximo passo".
  if (value.occurredAt && new Date(value.occurredAt).getTime() > Date.now() + 5 * 60_000) {
    issue.addIssue({ code: "custom", path: ["occurredAt"], message: "A data do contato não pode estar no futuro." });
  }
});

async function opportunity(context: OrganizationContext, opportunityId: string) {
  return ensureFound(await context.db.prepare("SELECT id, client_id FROM crm_opportunities WHERE id = ?1 AND organization_id = ?2")
    .bind(opportunityId, context.organization.id).first<{ id: string; client_id: string | null }>(), "Oportunidade");
}

const activityColumns = "id, opportunity_id, client_id, kind, summary, occurred_at, author_name, created_at";

export async function GET(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "crm", "view");
    const { opportunityId } = await route.params;
    await opportunity(context, opportunityId);
    const rows = await context.db.prepare(
      `SELECT ${activityColumns} FROM crm_activities WHERE opportunity_id = ?1 AND organization_id = ?2
       ORDER BY occurred_at DESC, created_at DESC LIMIT ${HISTORY_LIMIT}`,
    ).bind(opportunityId, context.organization.id).all<ActivityRow>();
    const counted = await context.db.prepare("SELECT COUNT(*) AS total FROM crm_activities WHERE opportunity_id = ?1 AND organization_id = ?2")
      .bind(opportunityId, context.organization.id).first<{ total: number }>();
    const total = Number(counted?.total ?? rows.results.length);
    return Response.json({ activities: rows.results.map(activityResponse), total, truncated: total > rows.results.length });
  });
}

export async function POST(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "crm", "edit");
    const { opportunityId } = await route.params;
    const current = await opportunity(context, opportunityId);
    const parsed = activitySchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const data = parsed.data;
    const id = crypto.randomUUID();
    await context.db.batch([
      activityStatement(context.db, {
        id, organizationId: context.organization.id, opportunityId, clientId: current.client_id,
        kind: data.kind, summary: data.summary,
        occurredAt: new Date(data.occurredAt ?? Date.now()).toISOString(), authorName: context.user.displayName,
      }),
      auditStatement(context, "crm.activity_created", "crm_opportunity", opportunityId, { activityId: id, kind: data.kind }),
    ]);
    const row = ensureFound(await context.db.prepare(`SELECT ${activityColumns} FROM crm_activities WHERE id = ?1 AND organization_id = ?2`)
      .bind(id, context.organization.id).first<ActivityRow>(), "Atividade");
    return Response.json({ activity: activityResponse(row) }, { status: 201 });
  });
}
