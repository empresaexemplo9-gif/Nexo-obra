import { z } from "zod";
import {
  ApiError,
  apiRoute,
  requireOrganizationContext,
  requireModulePermission,
  requireFerramenta,
  auditStatement,
  jsonBody,
  validationError,
  type OrganizationContext,
} from "@/lib/server/backend";
import { detalharPedido, eventoStatement, gravarComRevisao } from "@/lib/server/compras";
import { conferirNota, notaSchema, type RegistroNota } from "@/lib/conferencia-nota";

type Route = { params: Promise<{ requestId: string }> };
async function carregar(c: OrganizationContext, id: string) {
  const { results } = await c.db
    .prepare(
      "SELECT id,author_name,created_at,void_reason,void_by,void_at,data_json FROM supplier_invoices WHERE organization_id=?1 AND request_id=?2 ORDER BY created_at DESC",
    )
    .bind(c.organization.id, id)
    .all<Omit<RegistroNota, "data"> & { data_json: string }>();
  return results.map(({ data_json, ...rest }) => ({ ...rest, data: JSON.parse(data_json) as RegistroNota["data"] }));
}
export async function GET(req: Request, route: Route) {
  return apiRoute(async () => {
    const c = await requireOrganizationContext(req);
    requireModulePermission(c, "purchases", "view");
    requireFerramenta(c, "purchases");
    const { requestId } = await route.params;
    const { request } = await detalharPedido(c, requestId);
    return Response.json(
      { notes: await carregar(c, requestId), revision: request.revision },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  });
}
const schema = z.union([
  z.object({ revision: z.number().int(), nota: notaSchema }).strict(),
  z
    .object({ revision: z.number().int(), voidId: z.string().uuid(), reason: z.string().trim().min(3).max(500) })
    .strict(),
]);
export async function POST(req: Request, route: Route) {
  return apiRoute(async () => {
    const c = await requireOrganizationContext(req);
    requireModulePermission(c, "purchases", "edit");
    requireFerramenta(c, "purchases");
    const { requestId: id } = await route.params;
    const { request, items, quotes } = await detalharPedido(c, id);
    const parsed = schema.safeParse(await jsonBody(req));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const d = parsed.data,
      org = c.organization.id,
      now = new Date().toISOString();
    if (request.revision !== d.revision)
      throw new ApiError(409, "stale", "Reabra o pedido para conferir o saldo atualizado.");
    const anteriores = (await carregar(c, id)).filter((n) => !n.void_at);
    const batch = [
      c.db
        .prepare(
          "UPDATE purchase_requests SET revision=revision+1,updated_at=?1 WHERE id=?2 AND organization_id=?3 AND revision=?4",
        )
        .bind(now, id, org, d.revision),
    ];
    if ("voidId" in d) {
      const n = anteriores.find((n) => n.id === d.voidId);
      if (!n) throw new ApiError(404, "not_found", "Nota ativa não encontrada.");
      batch.push(
        c.db
          .prepare(
            "UPDATE supplier_invoices SET void_reason=?1,void_by=?2,void_at=?3 WHERE organization_id=?4 AND request_id=?5 AND id=?6 AND void_at IS NULL",
          )
          .bind(d.reason, c.user.displayName, now, org, id, n.id),
        eventoStatement(c, id, "invoice_void", `Conferência da nota ${n.data.nota.number} cancelada. ${d.reason}`),
        auditStatement(c, "invoice.void", "supplier_invoice", n.id, { requestId: id }),
      );
    } else {
      const q = quotes.find((q) => q.id === request.selectedQuoteId);
      if (!q || !["comprado", "em_entrega", "entregue"].includes(request.status))
        throw new ApiError(409, "not_ordered", "Confirme a compra antes de conferir a nota.");
      const nota = d.nota;
      let resultado;
      try {
        resultado = conferirNota(
          items,
          q,
          anteriores.map((n) => n.data.nota),
          nota,
        );
      } catch (e) {
        throw new ApiError(400, "invoice_invalid", (e as Error).message);
      }
      if (resultado.alertas.length && nota.reason.length < 3)
        throw new ApiError(400, "invoice_review", "Registre como a equipe tratará as divergências.");
      const invoiceId = crypto.randomUUID();
      batch.push(
        c.db
          .prepare(
            "INSERT INTO supplier_invoices (id,organization_id,request_id,supplier_id,number,data_json,author_name,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
          )
          .bind(
            invoiceId,
            org,
            id,
            q.supplierId,
            nota.number,
            JSON.stringify({ nota, resultado }),
            c.user.displayName,
            now,
          ),
        eventoStatement(
          c,
          id,
          "invoice_checked",
          `Nota ${nota.number} conferida · ${resultado.alertas.length} alerta(s).`,
        ),
        auditStatement(c, "invoice.checked", "supplier_invoice", invoiceId, {
          requestId: id,
          alerts: resultado.alertas.length,
        }),
      );
    }
    try {
      await gravarComRevisao(c, batch);
    } catch (e) {
      if (
        /unique.*supplier_invoices|idx_invoice/i.test(String(e) + " " + String((e as { cause?: unknown }).cause ?? ""))
      )
        throw new ApiError(409, "invoice_duplicate", "Série e número já conferidos para este fornecedor.");
      throw e;
    }
    return Response.json({ ok: true });
  });
}
