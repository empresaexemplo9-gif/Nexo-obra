import { apiRoute, requireModulePermission, requireOrganizationContext } from "@/lib/server/backend";
import { buscarNoCatalogo } from "@/lib/server/compras";

export const dynamic = "force-dynamic";

// Consulta à referência GOINFRA já importada no banco (a mesma busca que alimenta o
// cadastro de produtos), aberta a quem vê orçamentos. Só leitura; sem tabela importada a
// resposta vem vazia com o motivo — nenhum preço é inventado.
export async function GET(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "budgets", "view");
    const busca = (new URL(request.url).searchParams.get("q") ?? "").trim();
    if (busca.length < 2 || busca.length > 120) return Response.json({ items: [], emptyReason: "Digite pelo menos 2 letras ou o código." });
    const resultado = await buscarNoCatalogo(context, "goinfra", busca);
    return Response.json({
      items: resultado.items.filter((item) => item.unitCostCents !== null).map((item) => ({ code: item.code, description: item.description, unit: item.unit, unitCostCents: item.unitCostCents, label: item.label, sourceReference: item.reference })),
      emptyReason: resultado.emptyReason,
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
