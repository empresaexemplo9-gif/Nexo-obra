import { ApiError, type OrganizationContext } from "@/lib/server/backend";
import { conferirProposta } from "@/lib/conferencia-proposta";
import { parseContent, type ProposalRow } from "@/lib/server/proposals";
import { carregarLinhas } from "@/lib/server/orcamento";
import { z } from "zod";

export const camposRevisao = { reviewed: z.boolean().optional(), updatedAt: z.number().int().optional() };
export async function validarRevisao(
  c: OrganizationContext,
  p: ProposalRow,
  data: { reviewed?: boolean; updatedAt?: number },
) {
  if (data.updatedAt !== undefined && data.updatedAt !== p.updated_at)
    throw new ApiError(409, "stale_proposal", "A proposta mudou. Reabra e confira antes de continuar.");
  if (!p.budget_version_id) return;
  const budget = await c.db
    .prepare("SELECT id FROM budget_versions WHERE id=?1 AND organization_id=?2")
    .bind(p.budget_version_id, c.organization.id)
    .first();
  if (!budget) throw new ApiError(409, "missing_source", "O orçamento de origem não está disponível.");
  const check = conferirProposta(await carregarLinhas(c.db, p.budget_version_id), parseContent(p.content_json));
  if ((check.changes.length || check.discountCents) && !(data.reviewed && data.updatedAt === p.updated_at))
    throw new ApiError(409, "proposal_review", "Confira e confirme as diferenças em relação ao orçamento.");
}
