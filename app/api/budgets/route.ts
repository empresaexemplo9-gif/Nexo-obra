import { budgetResponse, budgetSelect, type BudgetRow } from "@/lib/server/budgets-records";
import { z } from "zod";

import { ApiError, apiRoute, auditStatement, jsonBody, requireModulePermission, requireOrganizationContext, validationError, requireFerramenta } from "@/lib/server/backend";

export const dynamic = "force-dynamic";

const createBudgetSchema = z.object({
  projectId: z.string().uuid(),
  code: z.string().trim().min(2).max(40),
  bdiPercent: z.number().min(0).max(200).default(0),
  marginPercent: z.number().min(0).max(200).default(0),
});

export async function GET(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "budgets", "view");
    const projectId=new URL(request.url).searchParams.get("projectId");
    const selectedId=new URL(request.url).searchParams.get("selectedId")||"";
    const result=projectId ? await context.db.prepare(`${budgetSelect} WHERE b.organization_id=?1 AND b.project_id=?2 ORDER BY b.updated_at DESC`).bind(context.organization.id,projectId).all<BudgetRow>()
      : await context.db.prepare(`${budgetSelect} WHERE b.organization_id = ?1 ORDER BY (b.id=?2) DESC,b.updated_at DESC LIMIT 100`).bind(context.organization.id,selectedId).all<BudgetRow>();
    return Response.json({ budgets: result.results.map(budgetResponse) });
  });
}

export async function POST(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireFerramenta(context, "budgets");
    requireModulePermission(context, "budgets", "edit");
    const parsed = createBudgetSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const data = parsed.data;
    const project = await context.db.prepare("SELECT id FROM projects WHERE id = ?1 AND organization_id = ?2").bind(data.projectId, context.organization.id).first();
    if (!project) throw new ApiError(400, "invalid_project", "O projeto não pertence à empresa atual.");
    // A versão é contada por código dentro da empresa (é o que o índice único garante), então
    // um código só pode pertencer a uma obra: reutilizá-lo em outra faria a "versão 2" de uma
    // obra ser o orçamento de outra. Código já usado em outra obra é recusado.
    const emOutraObra = (organizacao: string, obra: string, codigo: string) => `SELECT 1 FROM budget_versions WHERE organization_id = ${organizacao} AND code = ${codigo} AND project_id IS NOT ${obra}`;
    const codigoEmUso = new ApiError(409, "budget_code_in_use", "Este código já identifica o orçamento de outra obra. Use outro código.");
    if (await context.db.prepare(`${emOutraObra("?1", "?2", "?3")} LIMIT 1`).bind(context.organization.id, data.projectId, data.code).first()) throw codigoEmUso;
    const current = await context.db.prepare("SELECT MAX(version) AS version FROM budget_versions WHERE organization_id = ?1 AND code = ?2").bind(context.organization.id, data.code).first<{ version: number | null }>();
    const version = (current?.version ?? 0) + 1;
    const id = crypto.randomUUID();
    let results;
    try {
      // A mesma conferência vai dentro do INSERT: duas obras criando o mesmo código ao mesmo
      // tempo não podem as duas passar pela leitura acima.
      results = await context.db.batch([
        context.db.prepare(`INSERT INTO budget_versions (id, organization_id, project_id, code, version, status, direct_cost_cents, bdi_percent, margin_percent, total_cents, created_at, updated_at)
          SELECT ?1, ?2, ?3, ?4, ?5, 'draft', 0, ?6, ?7, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP WHERE NOT EXISTS (${emOutraObra("?2", "?3", "?4")})`).bind(id, context.organization.id, data.projectId, data.code, version, data.bdiPercent, data.marginPercent),
        auditStatement(context, "budget.created", "budget", id, { projectId: data.projectId, code: data.code, version }),
      ]);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint")) throw new ApiError(409, "budget_version_conflict", "Outra versão foi criada ao mesmo tempo. Tente novamente.");
      throw error;
    }
    if (!results[0]?.meta?.changes) throw codigoEmUso;
    const budget = await context.db.prepare(`${budgetSelect} WHERE b.id = ?1 AND b.organization_id = ?2`).bind(id, context.organization.id).first<BudgetRow>();
    return Response.json({ budget: budgetResponse(budget!) }, { status: 201 });
  });
}
