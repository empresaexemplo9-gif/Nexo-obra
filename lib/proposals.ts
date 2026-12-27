import { z } from "zod";

// Proposta comercial: o documento que o cliente recebe, lê e aceita.
//
// Este arquivo é compartilhado entre servidor e navegador: só tipos, validação e funções
// puras. Nada de banco, segredo ou rede aqui.

export const PROPOSAL_STATUSES = ["draft", "scheduled", "sent", "accepted", "cancelled"] as const;
export type ProposalStatus = typeof PROPOSAL_STATUSES[number];
export const PROPOSAL_CHANNELS = ["email", "whatsapp", "link"] as const;
export type ProposalChannel = typeof PROPOSAL_CHANNELS[number];

export const proposalStatusLabels: Record<ProposalStatus, string> = {
  draft: "Rascunho",
  scheduled: "Agendada",
  sent: "Enviada",
  accepted: "Aceita",
  cancelled: "Cancelada",
};

export const proposalChannelLabels: Record<ProposalChannel, string> = {
  email: "e-mail",
  whatsapp: "WhatsApp",
  link: "link copiado",
};

const text = (max: number) => z.string().trim().max(max);

export const proposalSectionSchema = z.object({
  id: z.string().trim().min(1).max(40),
  title: text(120),
  body: text(8000),
}).strict();

export const MAX_PROPOSAL_ITEMS = 2000;
export const proposalItemSchema = z.object({
  id: z.string().trim().min(1).max(40),
  description: text(500).min(1, "Descreva o item."),
  unit: text(20).default("un"),
  quantity: z.number().finite().min(0).max(1_000_000_000),
  unitPriceCents: z.number().int().min(0).max(100_000_000_000),
}).strict();

// Parcela do cronograma de pagamento. O valor vem em percentual do total OU em centavos, e
// o vencimento em dias depois do aceite OU em data fixa — nunca os dois ao mesmo tempo.
// O percentual aceita até quatro casas para que "três parcelas iguais" feche em 100.
export const proposalParcelaSchema = z.object({
  id: z.string().trim().min(1).max(40),
  descricao: text(120).min(1, "Descreva a parcela."),
  percentual: z.number().finite().gt(0, "O percentual da parcela precisa ser maior que zero.").max(100, "O percentual da parcela não passa de 100.").optional(),
  valorCents: z.number().int().min(1, "O valor da parcela precisa ser maior que zero.").max(100_000_000_000).optional(),
  vencimentoDias: z.number().int().min(0).max(3650).optional(),
  data: z.string().date("Use a data no formato AAAA-MM-DD.").optional(),
}).strict().superRefine((value, issue) => {
  if ((value.percentual === undefined) === (value.valorCents === undefined)) {
    issue.addIssue({ code: "custom", path: ["percentual"], message: "Informe o percentual ou o valor da parcela, não os dois." });
  }
  if ((value.vencimentoDias === undefined) === (value.data === undefined)) {
    issue.addIssue({ code: "custom", path: ["vencimentoDias"], message: "Informe o vencimento em dias após o aceite ou em data, não os dois." });
  }
});

const proposalContentShape = z.object({
  heading: text(160),
  sectionsBefore: z.array(proposalSectionSchema).max(20),
  itemsTitle: text(120),
  items: z.array(proposalItemSchema).max(MAX_PROPOSAL_ITEMS),
  discountCents: z.number().int().min(0).max(100_000_000_000),
  sectionsAfter: z.array(proposalSectionSchema).max(20),
  closing: text(2000),
  /** Cronograma de pagamento. Ausente em proposta antiga e em proposta sem parcelamento. */
  parcelas: z.array(proposalParcelaSchema).max(60).optional(),
}).strict();

export type ProposalSection = z.infer<typeof proposalSectionSchema>;
export type ProposalItem = z.infer<typeof proposalItemSchema>;
export type ProposalParcela = z.infer<typeof proposalParcelaSchema>;
export type ProposalContent = z.infer<typeof proposalContentShape>;

// O cronograma tem de fechar com o total da própria proposta, sem tolerância: a conta é
// refeita aqui, no servidor, com os itens que vieram no mesmo conteúdo.
export const proposalContentSchema = proposalContentShape.superRefine((content, issue) => {
  const problem = parcelasProblem(content.parcelas, proposalTotals(content).totalCents);
  if (problem) issue.addIssue({ code: "custom", path: ["parcelas"], message: problem });
});

export function newId() {
  return crypto.randomUUID().slice(0, 12);
}

/** Texto inicial de uma proposta nova. Tudo aqui é editável na tela. */
export function defaultProposalContent(items: ProposalItem[] = []): ProposalContent {
  return {
    heading: "Proposta comercial",
    sectionsBefore: [
      { id: newId(), title: "Apresentação", body: "Agradecemos a oportunidade de apresentar esta proposta. A seguir estão o escopo, os valores e as condições para a realização do trabalho." },
      { id: newId(), title: "Escopo dos serviços", body: "" },
    ],
    itemsTitle: "Investimento",
    items,
    discountCents: 0,
    sectionsAfter: [
      { id: newId(), title: "Prazo de execução", body: "" },
      { id: newId(), title: "Condições de pagamento", body: "" },
      { id: newId(), title: "Observações", body: "Valores válidos até a data de validade desta proposta. Serviços não descritos no escopo serão orçados à parte." },
    ],
    closing: "Ficamos à disposição para esclarecer qualquer ponto.",
  };
}

/** Total de cada linha em centavos, arredondado uma vez só, como na exibição. */
export function itemTotalCents(item: Pick<ProposalItem, "quantity" | "unitPriceCents">) {
  return Math.round(item.quantity * item.unitPriceCents);
}

export function proposalTotals(content: Pick<ProposalContent, "items" | "discountCents">) {
  const subtotalCents = content.items.reduce((sum, item) => sum + itemTotalCents(item), 0);
  const discountCents = Math.min(content.discountCents, subtotalCents);
  return { subtotalCents, discountCents, totalCents: subtotalCents - discountCents };
}

// ─── CRONOGRAMA DE PAGAMENTO ───

/** Percentual em décimos de milésimo (inteiro), para somar sem erro de ponto flutuante. */
const percentUnits = (percentual: number) => Math.round(percentual * 10_000);
const FULL_PERCENT = 1_000_000;

/**
 * Diz por que o cronograma não fecha com o total, ou null quando está certo.
 * Percentuais somam exatamente 100; valores somam exatamente o total, centavo a centavo.
 */
export function parcelasProblem(parcelas: ProposalParcela[] | undefined, totalCents: number): string | null {
  if (!parcelas?.length) return null;
  const emPercentual = parcelas.filter((parcela) => parcela.percentual !== undefined).length;
  if (emPercentual !== 0 && emPercentual !== parcelas.length) {
    return "Use percentual em todas as parcelas ou valor em todas.";
  }
  if (emPercentual) {
    if (parcelas.some((parcela) => Math.abs(parcela.percentual! * 10_000 - percentUnits(parcela.percentual!)) > 1e-6)) {
      return "O percentual da parcela aceita até quatro casas decimais.";
    }
    const soma = parcelas.reduce((sum, parcela) => sum + percentUnits(parcela.percentual!), 0);
    if (soma !== FULL_PERCENT) {
      return `Os percentuais das parcelas somam ${(soma / 10_000).toLocaleString("pt-BR", { maximumFractionDigits: 4 })}%. A soma precisa ser 100%.`;
    }
    return null;
  }
  const soma = parcelas.reduce((sum, parcela) => sum + (parcela.valorCents ?? 0), 0);
  if (soma !== totalCents) {
    return `As parcelas somam ${formatMoney(soma)} e o total da proposta é ${formatMoney(totalCents)}. Ajuste as parcelas.`;
  }
  return null;
}

export type ParcelaCalculada = {
  id: string; descricao: string; valorCents: number;
  /** Como o vencimento foi combinado. */
  vencimentoDias: number | null; data: string | null;
};

/**
 * Parcelas em centavos a partir do total. Em percentual, cada parcela é arredondada ao
 * centavo e a última absorve o resto, de modo que a soma é sempre exatamente o total.
 * Devolve lista vazia quando não há cronograma ou quando ele não fecha com o total.
 */
export function parcelasEmCentavos(parcelas: ProposalParcela[] | undefined, totalCents: number): ParcelaCalculada[] {
  if (!parcelas?.length || parcelasProblem(parcelas, totalCents)) return [];
  const share = (parcela: ProposalParcela, round: (value: number) => number) =>
    parcela.valorCents ?? round(totalCents * percentUnits(parcela.percentual!) / FULL_PERCENT);
  const compute = (round: (value: number) => number) => {
    let restante = totalCents;
    return parcelas.map((parcela, index) => {
      const valorCents = index === parcelas.length - 1 ? restante : share(parcela, round);
      restante -= valorCents;
      return { id: parcela.id, descricao: parcela.descricao, valorCents, vencimentoDias: parcela.vencimentoDias ?? null, data: parcela.data ?? null };
    });
  };
  const arredondado = compute(Math.round);
  // Total minúsculo com muitas parcelas: arredondar para cima poderia deixar a última
  // negativa. Truncando, o resto que sobra para a última nunca é negativo.
  return arredondado[arredondado.length - 1].valorCents < 0 ? compute(Math.floor) : arredondado;
}

/** "Entrada + N parcelas": entrada em percentual e o restante dividido em partes iguais. */
export function gerarParcelas(input: { entradaPercentual: number; quantidade: number; intervaloDias: number }): ProposalParcela[] {
  const quantidade = Math.max(0, Math.min(59, Math.floor(input.quantidade)));
  const entrada = quantidade === 0 ? FULL_PERCENT : Math.max(0, Math.min(FULL_PERCENT, percentUnits(input.entradaPercentual)));
  const intervalo = Math.max(1, Math.min(365, Math.floor(input.intervaloDias)));
  const parcelas: ProposalParcela[] = [];
  if (entrada > 0) parcelas.push({ id: newId(), descricao: quantidade ? "Entrada" : "Pagamento único", percentual: entrada / 10_000, vencimentoDias: 0 });
  const restante = FULL_PERCENT - entrada;
  if (quantidade > 0 && restante > 0) {
    const base = Math.floor(restante / quantidade);
    for (let index = 0; index < quantidade; index += 1) {
      const unidades = index === quantidade - 1 ? restante - base * (quantidade - 1) : base;
      parcelas.push({ id: newId(), descricao: `Parcela ${index + 1} de ${quantidade}`, percentual: unidades / 10_000, vencimentoDias: intervalo * (index + 1) });
    }
  }
  return parcelas;
}

/** "na assinatura", "30 dias após o aceite" ou a data por extenso. */
export function parcelaVencimento(parcela: Pick<ParcelaCalculada, "vencimentoDias" | "data">) {
  if (parcela.data) {
    const [year, month, day] = parcela.data.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }
  if (!parcela.vencimentoDias) return "No aceite";
  return parcela.vencimentoDias === 1 ? "1 dia após o aceite" : `${parcela.vencimentoDias} dias após o aceite`;
}

export const formatMoney = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const formatQuantity = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 4 });

/**
 * Data e hora por extenso: "17 de outubro de 2026 às 10:32". No documento vai o fuso da
 * empresa; na tela da equipe, sem fuso, vale o relógio de quem está olhando.
 */
export function formatDateTime(ms: number, timezone?: string) {
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" };
  try { return new Date(ms).toLocaleString("pt-BR", timezone ? { ...options, timeZone: timezone } : options); }
  catch { return new Date(ms).toLocaleString("pt-BR", { ...options, timeZone: "America/Sao_Paulo" }); }
}

export function formatDate(ms: number, timezone?: string) {
  const options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };
  try { return new Date(ms).toLocaleDateString("pt-BR", timezone ? { ...options, timeZone: timezone } : options); }
  catch { return new Date(ms).toLocaleDateString("pt-BR", { ...options, timeZone: "America/Sao_Paulo" }); }
}

export function validUntil(issuedAt: number, validityDays: number) {
  return issuedAt + validityDays * 86_400_000;
}

/** Mensagem que acompanha o link. O usuário pode editar antes de enviar. */
export function defaultProposalMessage(input: { recipientName: string; organizationName: string; code: string; title: string }) {
  const firstName = input.recipientName.trim().split(/\s+/)[0] ?? "";
  return [
    `Olá${firstName ? `, ${firstName}` : ""}!`,
    "",
    `Segue a proposta ${input.code} — ${input.title}.`,
    "Pelo link você lê a proposta completa e, se estiver de acordo, registra o aceite na própria página.",
    "",
    input.organizationName,
  ].join("\n");
}

/**
 * Número de WhatsApp no formato internacional, só dígitos. Número brasileiro sem DDI
 * (10 ou 11 dígitos) ganha o 55. Retorna null quando não dá para confiar no número.
 */
export function whatsappNumber(phone: string | null | undefined) {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  if (digits.length >= 12 && digits.length <= 15) return digits;
  return null;
}

export function whatsappUrl(phone: string | null | undefined, message: string, link: string) {
  const number = whatsappNumber(phone);
  const body = encodeURIComponent(`${message}\n\n${link}`);
  return number ? `https://wa.me/${number}?text=${body}` : `https://wa.me/?text=${body}`;
}

export function emailUrl(email: string | null | undefined, subject: string, message: string, link: string) {
  const query = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${message}\n\n${link}`)}`;
  return `mailto:${encodeURIComponent((email ?? "").trim())}?${query}`;
}

export function gmailUrl(email: string | null | undefined, subject: string, message: string, link: string) {
  const params = new URLSearchParams({ view: "cm", fs: "1", to: (email ?? "").trim(), su: subject, body: `${message}\n\n${link}` });
  return `https://mail.google.com/mail/?${params.toString()}`;
}
