import { z } from "zod";

import { getDatabase } from "@/db";
import { ApiError, apiRoute, jsonBody, validationError } from "@/lib/server/backend";
import { acceptanceAuditId, loadProposalByToken, parseContent } from "@/lib/server/proposals";
import { rejectCrossSiteMutation } from "@/lib/server/superadmin";
import { requestEvidenceHashes } from "@/lib/server/terms";
import { formatMoney, parcelasEmCentavos, validUntil } from "@/lib/proposals";

export const dynamic = "force-dynamic";

// Aceite do cliente dentro da proposta recebida.
//
// O cliente não tem conta; o link assinado é a credencial. Como evidência ficam o nome
// e o documento informados, a data, o hash do IP e do navegador e uma cópia exata do
// conteúdo e do total aceitos — editar a proposta depois não muda o que foi aceito.
//
// `version` é o `updated_at` da proposta que a página mostrou. Se a equipe editou a
// proposta depois que o cliente abriu, o aceite é recusado e a página pede para recarregar:
// ninguém aceita uma versão que não leu.
//
// ─── O QUE O ACEITE DESENCADEIA ───
//
// No mesmo lote do aceite, sem ninguém recadastrar nada:
// - o orçamento de origem, se estava "enviado", passa a "aprovado" (a única transição
//   válida a partir de enviado que o aceite representa). Em qualquer outra situação o
//   orçamento não é tocado, e o evento de auditoria diz em qual situação ele estava;
// - o projeto recebe o total aceito em `budget_cents` somente se ainda estava zerado;
// - oportunidade do CRM só é tocada quando a ligação é explícita: a que foi convertida
//   neste projeto (`won_project_id`). Ela já está ganha; recebe uma anotação no histórico.
//   Não se adivinha oportunidade pelo cliente.
// Cada efeito só casa se ESTE pedido aceitou a proposta (mesmo `accepted_at`), e os
// registros têm id derivado da proposta: repetir o pedido não duplica nada.

/** Dia do calendário (AAAA-MM-DD) de um instante no fuso da empresa. */
function localDay(ms: number, timezone: string) {
  try { return new Date(ms).toLocaleDateString("en-CA", { timeZone: timezone }); }
  catch { return new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }); }
}

const acceptSchema = z.object({
  name: z.string().trim().min(3, "Informe seu nome completo.").max(160),
  document: z.string().trim().max(30).transform((value) => value || null).nullable().optional(),
  agree: z.literal(true, { message: "Confirme que leu e está de acordo." }),
  version: z.number().int().positive(),
}).strict();

export async function POST(request: Request, route: { params: Promise<{ token: string }> }) {
  return apiRoute(async () => {
    rejectCrossSiteMutation(request);
    const { token } = await route.params;
    const parsed = acceptSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const db = getDatabase();
    const row = await loadProposalByToken(db, token);
    if (!row) throw new ApiError(404, "proposal_not_found", "Proposta não encontrada ou fora do ar.");
    if (row.status === "accepted") throw new ApiError(409, "proposal_already_accepted", "Esta proposta já foi aceita.");
    const issuedAt = row.issued_at ?? row.sent_at ?? row.created_at;
    if (Date.now() > validUntil(issuedAt, Number(row.validity_days))) {
      throw new ApiError(410, "proposal_expired", "O prazo de validade desta proposta terminou. Peça uma proposta atualizada.");
    }
    if (parsed.data.version !== Number(row.updated_at)) {
      throw new ApiError(409, "proposal_changed", "A proposta foi atualizada depois que você abriu. Recarregue a página para ler a versão atual.");
    }
    const evidence = await requestEvidenceHashes(request);
    const now = Date.now();
    const totalCents = Number(row.total_cents);
    // As parcelas entram na cópia aceita já em centavos e com a data de vencimento
    // resolvida: o que o cliente aceitou não muda se a proposta for recalculada depois.
    const parcelas = parcelasEmCentavos(parseContent(row.content_json).parcelas, totalCents).map((parcela) => ({
      ...parcela, venceEm: parcela.data ?? localDay(now + (parcela.vencimentoDias ?? 0) * 86_400_000, row.timezone),
    }));
    const snapshot = JSON.stringify({ title: row.title, totalCents, content: JSON.parse(row.content_json), version: row.updated_at, parcelas });

    const organizationId = row.organization_id;
    const actor = `cliente:${parsed.data.name}`;
    // ?1 proposta, ?2 empresa (a da própria proposta), ?3 instante do aceite.
    const acceptedHere = "EXISTS (SELECT 1 FROM proposals WHERE id = ?1 AND organization_id = ?2 AND status = 'accepted' AND accepted_at = ?3)";
    // O cliente não tem usuário. O evento fica em nome de quem enviou a proposta (ou do
    // dono da empresa) e o nome informado pelo cliente vai em `ator`.
    const teamActor = `(SELECT COALESCE(
        (SELECT actor_user_id FROM audit_events WHERE organization_id = ?2 AND entity_type = 'proposal' AND entity_id = ?1 ORDER BY created_at DESC LIMIT 1),
        (SELECT external_user_id FROM members WHERE organization_id = ?2 AND role = 'owner' ORDER BY id LIMIT 1)) AS id) actor`;
    const budgetStatus = "(SELECT status FROM budget_versions WHERE id = ?6 AND organization_id = ?2)";
    const projectCents = "(SELECT budget_cents FROM projects WHERE id = ?7 AND organization_id = ?2)";

    const result = await db.batch([
      db.prepare(
        `UPDATE proposals SET status = 'accepted', accepted_at = ?1, accepted_name = ?2, accepted_document = ?3,
           accepted_snapshot_json = ?4, accepted_ip_hash = ?5, accepted_user_agent_hash = ?6,
           first_viewed_at = COALESCE(first_viewed_at, ?1), last_viewed_at = ?1
         WHERE id = ?7 AND status = 'sent' AND updated_at = ?8`,
      ).bind(now, parsed.data.name, parsed.data.document ?? null, snapshot, evidence.ipHash, evidence.userAgentHash, row.id, row.updated_at),
      // Antes de propagar: o evento registra a situação que o aceite encontrou.
      db.prepare(
        `INSERT OR IGNORE INTO audit_events (id, organization_id, actor_user_id, action, entity_type, entity_id, metadata_json, created_at)
         SELECT ?8, ?2, actor.id, 'proposal.accepted', 'proposal', ?1, json_object(
           'ator', ?4, 'totalCents', ?5,
           'orcamentoId', ?6,
           'orcamento', CASE WHEN ?6 IS NULL THEN 'sem_orcamento' WHEN ${budgetStatus} IS NULL THEN 'nao_encontrado'
             WHEN ${budgetStatus} = 'sent' THEN 'aprovado' ELSE 'nao_propagado' END,
           'orcamentoSituacaoAnterior', ${budgetStatus},
           'orcamentoTotalCents', (SELECT total_cents FROM budget_versions WHERE id = ?6 AND organization_id = ?2),
           'projetoId', ?7,
           'projeto', CASE WHEN ?7 IS NULL OR ${projectCents} IS NULL THEN 'sem_projeto'
             WHEN ${projectCents} = 0 AND ?5 > 0 THEN 'valor_gravado' ELSE 'valor_mantido' END,
           'projetoValorAnteriorCents', ${projectCents},
           'oportunidades', (SELECT COUNT(*) FROM crm_opportunities WHERE organization_id = ?2 AND won_project_id = ?7)
         ), ?3
         FROM ${teamActor} WHERE actor.id IS NOT NULL AND ${acceptedHere}`,
      ).bind(row.id, organizationId, now, actor, totalCents, row.budget_version_id, row.project_id, acceptanceAuditId(row.id)),
      ...(row.budget_version_id ? [
        db.prepare(
          `INSERT OR IGNORE INTO audit_events (id, organization_id, actor_user_id, action, entity_type, entity_id, metadata_json, created_at)
           SELECT ?7, ?2, actor.id, 'budget.approved_by_proposal', 'budget', ?4, json_object('ator', ?5, 'proposalId', ?1, 'proposalCode', ?6, 'previousStatus', 'sent', 'status', 'approved'), ?3
           FROM ${teamActor} WHERE actor.id IS NOT NULL AND ${acceptedHere}
             AND EXISTS (SELECT 1 FROM budget_versions WHERE id = ?4 AND organization_id = ?2 AND status = 'sent')`,
        ).bind(row.id, organizationId, now, row.budget_version_id, actor, row.code, `aceite-orcamento:${row.id}`),
        db.prepare(
          `UPDATE budget_versions SET status = 'approved', approved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?4 AND organization_id = ?2 AND status = 'sent' AND ${acceptedHere}`,
        ).bind(row.id, organizationId, now, row.budget_version_id),
      ] : []),
      ...(row.project_id ? [
        db.prepare(
          `UPDATE projects SET budget_cents = ?5, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?4 AND organization_id = ?2 AND budget_cents = 0 AND ?5 > 0 AND ${acceptedHere}`,
        ).bind(row.id, organizationId, now, row.project_id, totalCents),
        db.prepare(
          `INSERT OR IGNORE INTO crm_activities (id, organization_id, opportunity_id, client_id, kind, summary, occurred_at, author_name, created_at)
           SELECT 'aceite:' || ?1 || ':' || o.id, ?2, o.id, o.client_id, 'note', ?5, ?6, ?7, CURRENT_TIMESTAMP
           FROM crm_opportunities o WHERE o.organization_id = ?2 AND o.won_project_id = ?4 AND ${acceptedHere}`,
        ).bind(row.id, organizationId, now, row.project_id,
          `Proposta ${row.code} aceita pelo cliente · ${formatMoney(totalCents)}`, new Date(now).toISOString(), `${parsed.data.name} (cliente)`),
      ] : []),
    ]);
    if (!result[0]?.meta?.changes) throw new ApiError(409, "proposal_changed", "A proposta mudou enquanto você lia. Recarregue a página.");
    return Response.json({ accepted: true, acceptedAt: now, acceptedName: parsed.data.name });
  });
}
