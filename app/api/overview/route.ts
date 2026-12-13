import { z } from "zod";

import { ApiError, apiRoute, requireModulePermission, requireOrganizationContext, validationError } from "@/lib/server/backend";
import { carregarPainel } from "@/lib/server/painel";
import { usageDayKey } from "@/lib/server/usage";

export const dynamic = "force-dynamic";

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const filtroSchema = z.object({
  dias: z.coerce.number().int().min(7).max(730).optional(),
  desde: dia.optional(),
  ate: dia.optional(),
  projectId: z.string().trim().min(1).max(80).optional(),
  memberId: z.string().trim().min(1).max(120).optional(),
});

// Painel gerencial da empresa da sessão. Cada bloco só vem para quem pode ler o módulo
// de origem; sem permissão, o bloco é `null` e a tela não mostra o indicador.
export async function GET(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "overview", "view");
    const parsed = filtroSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const filtro = parsed.data;
    const agora = Date.now();
    const ate = filtro.ate ?? usageDayKey(agora, context.organization.timezone);
    const desde = filtro.desde ?? new Date(Date.parse(`${ate}T00:00:00Z`) - ((filtro.dias ?? 90) - 1) * 86_400_000).toISOString().slice(0, 10);
    if (desde > ate) throw validationError({ desde: ["O início do período vem antes do fim."] });

    // Obra e responsável do filtro precisam ser desta empresa: id de outra não filtra nada, é recusado.
    if (filtro.projectId) {
      const projeto = await context.db.prepare("SELECT id FROM projects WHERE id = ?1 AND organization_id = ?2").bind(filtro.projectId, context.organization.id).first();
      if (!projeto) throw new ApiError(404, "not_found", "Projeto ou obra não encontrado.");
    }
    if (filtro.memberId) {
      const membro = await context.db.prepare("SELECT id FROM members WHERE id = ?1 AND organization_id = ?2").bind(filtro.memberId, context.organization.id).first();
      if (!membro) throw new ApiError(404, "not_found", "Responsável não encontrado.");
    }

    const painel = await carregarPainel(context, { desde, ate, projectId: filtro.projectId ?? null, memberId: filtro.memberId ?? null, agora });
    return Response.json({ painel }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
