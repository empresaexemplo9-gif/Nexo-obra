// CRM: nomes de etapa, tipos de contato e origens do lead.
//
// Compartilhado entre servidor e navegador: só constantes e funções puras.

export const CRM_STAGES = [
  { value: "new", label: "Novo" },
  { value: "diagnosis", label: "Diagnóstico" },
  { value: "proposal", label: "Proposta" },
  { value: "negotiation", label: "Negociação" },
  { value: "won", label: "Ganho" },
  { value: "lost", label: "Perdido" },
] as const;

export const WON_STAGE = "won";
export const LOST_STAGE = "lost";

export const isClosedStage = (stage: string) => stage === WON_STAGE || stage === LOST_STAGE;

/** Nome da etapa para a tela. Etapa criada fora da lista padrão aparece com o próprio código. */
export function stageLabel(stage: string) {
  return CRM_STAGES.find((item) => item.value === stage)?.label ?? stage;
}

/** Etapas padrão mais as que a empresa já usa, sem repetir e na ordem do funil. */
export function stageOrder(extra: readonly string[] = []) {
  return Array.from(new Set([...CRM_STAGES.map((item) => item.value as string), ...extra]));
}

/** Tipos que a pessoa registra à mão. `stage_change` é gravado só pelo servidor. */
export const ACTIVITY_KINDS = ["call", "meeting", "visit", "email", "whatsapp", "note"] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number] | "stage_change";

export const activityKindLabels: Record<ActivityKind, string> = {
  call: "Ligação",
  meeting: "Reunião",
  visit: "Visita",
  email: "E-mail",
  whatsapp: "WhatsApp",
  note: "Anotação",
  stage_change: "Mudança de etapa",
};

/** Sugestões de origem. O campo aceita texto livre: cada empresa capta de um jeito. */
export const SOURCE_SUGGESTIONS = ["Indicação", "Site", "Instagram", "Google", "WhatsApp", "Cliente antigo", "Parceiro", "Evento"] as const;

export const sourceLabel = (source: string | null | undefined) => source?.trim() || "Sem origem";

export function stageChangeSummary(from: string, to: string) {
  return `${stageLabel(from)} → ${stageLabel(to)}`;
}
