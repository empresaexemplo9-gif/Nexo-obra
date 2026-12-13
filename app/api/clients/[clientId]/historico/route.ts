import { apiRoute, ensureFound, isPlatformSuperAdmin, requireModulePermission, requireOrganizationContext } from "@/lib/server/backend";
import { activityResponse, opportunityResponse, opportunitySelect, type ActivityRow, type OpportunityRow } from "@/lib/server/crm-records";

export const dynamic = "force-dynamic";

// Ficha do cliente: o cadastro e tudo o que a empresa já fez com ele, num pedido só.
//
// Cada bloco segue a permissão do seu módulo. Quem vê o CRM mas não vê projetos recebe
// `projects: null` — não uma lista vazia, que diria "este cliente não tem projeto".

type RouteContext = { params: Promise<{ clientId: string }> };

const BLOCK_LIMIT = 200;

type ClientRow = {
  id: string; name: string; document: string | null; email: string | null; phone: string | null;
  notes: string; created_at: string; updated_at: string;
};
type ProjectRow = { id: string; code: string; name: string; kind: string; status: string; phase: string; budget_cents: number; target_date: string | null };
type ProposalRow = {
  id: string; code: string; title: string; status: string; total_cents: number; project_id: string | null;
  sent_at: number | null; accepted_at: number | null; updated_at: number;
};

export async function GET(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "crm", "view");
    const { clientId } = await route.params;
    const { db, organization, member } = context;
    const client = ensureFound(await db.prepare(
      "SELECT id, name, document, email, phone, notes, created_at, updated_at FROM clients WHERE id = ?1 AND organization_id = ?2",
    ).bind(clientId, organization.id).first<ClientRow>(), "Cliente");
    const may = (module: "projects" | "budgets") => isPlatformSuperAdmin(context) || member.permissions[module].view;
    // Proposta é ferramenta contratada à parte: sem ela o bloco não existe para a empresa.
    const mayProposals = may("budgets") && (isPlatformSuperAdmin(context) || organization.enabledTools.includes("proposals"));

    const [opportunities, activities, activityCount, projects, proposals] = await Promise.all([
      db.prepare(`${opportunitySelect} WHERE o.client_id = ?1 AND o.organization_id = ?2 ORDER BY o.updated_at DESC LIMIT ${BLOCK_LIMIT}`)
        .bind(clientId, organization.id).all<OpportunityRow>(),
      db.prepare(
        `SELECT a.id, a.opportunity_id, o.title AS opportunity_title, a.client_id, a.kind, a.summary, a.occurred_at, a.author_name, a.created_at
         FROM crm_activities a
         LEFT JOIN crm_opportunities o ON o.id = a.opportunity_id AND o.organization_id = a.organization_id
         WHERE a.organization_id = ?2 AND a.client_id = ?1
         ORDER BY a.occurred_at DESC, a.created_at DESC LIMIT ${BLOCK_LIMIT}`,
      ).bind(clientId, organization.id).all<ActivityRow>(),
      db.prepare("SELECT COUNT(*) AS total FROM crm_activities WHERE organization_id = ?2 AND client_id = ?1")
        .bind(clientId, organization.id).first<{ total: number }>(),
      may("projects") ? db.prepare(
        `SELECT id, code, name, kind, status, phase, budget_cents, target_date FROM projects
         WHERE client_id = ?1 AND organization_id = ?2 ORDER BY updated_at DESC LIMIT ${BLOCK_LIMIT}`,
      ).bind(clientId, organization.id).all<ProjectRow>() : null,
      mayProposals ? db.prepare(
        `SELECT id, code, title, status, total_cents, project_id, sent_at, accepted_at, updated_at FROM proposals
         WHERE client_id = ?1 AND organization_id = ?2 ORDER BY updated_at DESC LIMIT ${BLOCK_LIMIT}`,
      ).bind(clientId, organization.id).all<ProposalRow>() : null,
    ]);

    const activityTotal = Number(activityCount?.total ?? activities.results.length);
    return Response.json({
      client: {
        id: client.id, name: client.name, document: client.document, email: client.email, phone: client.phone,
        notes: client.notes, createdAt: client.created_at, updatedAt: client.updated_at,
      },
      opportunities: opportunities.results.map(opportunityResponse),
      activities: activities.results.map(activityResponse),
      activitiesTotal: activityTotal,
      activitiesTruncated: activityTotal > activities.results.length,
      projects: projects ? projects.results.map((row) => ({
        id: row.id, code: row.code, name: row.name, kind: row.kind, status: row.status, phase: row.phase,
        budgetCents: Number(row.budget_cents), targetDate: row.target_date,
      })) : null,
      proposals: proposals ? proposals.results.map((row) => ({
        id: row.id, code: row.code, title: row.title, status: row.status, totalCents: Number(row.total_cents),
        projectId: row.project_id, sentAt: row.sent_at, acceptedAt: row.accepted_at, updatedAt: row.updated_at,
      })) : null,
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
