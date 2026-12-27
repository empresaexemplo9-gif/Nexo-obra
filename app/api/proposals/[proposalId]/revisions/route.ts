import {
  apiRoute,
  ensureFound,
  requireModulePermission,
  requireFerramenta,
  requireOrganizationContext,
} from "@/lib/server/backend";
export async function GET(req: Request, route: { params: Promise<{ proposalId: string }> }) {
  return apiRoute(async () => {
    const c = await requireOrganizationContext(req);
    requireModulePermission(c, "budgets", "view");
    requireFerramenta(c, "proposals");
    const { proposalId } = await route.params,
      org = c.organization.id;
    const id = new URL(req.url).searchParams.get("id");
    if (id) {
      const r = ensureFound(
        await c.db
          .prepare("SELECT snapshot_json FROM proposal_revisions WHERE organization_id=?1 AND proposal_id=?2 AND id=?3")
          .bind(org, proposalId, id)
          .first<{ snapshot_json: string }>(),
        "Revisão",
      );
      return Response.json(
        { snapshot: JSON.parse(r.snapshot_json) },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const { results } = await c.db
      .prepare(
        "SELECT id,author_name,saved_at FROM proposal_revisions WHERE organization_id=?1 AND proposal_id=?2 ORDER BY saved_at DESC",
      )
      .bind(org, proposalId)
      .all();
    return Response.json({ revisions: results }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
