// Tipos e utilidades das telas de orçamento. Os valores chegam do servidor em centavos e
// só viram texto em reais aqui, na borda da interface.
import type { TipoDeCusto } from "@/lib/orcamento-analise";
import type { ComposicaoBdi } from "@/lib/orcamento-bdi";
import { lerValorBrasileiro } from "@/lib/drap-envelope";

export type Budget = {
  id: string; projectId: string; projectName: string | null; code: string; version: number;
  status: string; directCostCents: number; bdiPercent: number; marginPercent: number;
  totalCents: number; itemCount: number; updatedAt: string; bdiBreakdown?: ComposicaoBdi | null;
};

export type BudgetItem = {
  id: string; code: string | null; description: string; unit: string; quantity: number;
  unitCostCents: number; unitPriceCents: number; source: string; sourceReference?: string | null; totalCents: number;
  kind?: "item" | "group"; parentItemId?: string | null; costType?: TipoDeCusto; calcMemory?: string;
  subtotalCents?: number; costSubtotalCents?: number; itemCount?: number;
};

export const MOTIVO_TRAVADO = "Orçamento enviado não muda. Copie para uma nova versão para alterar.";

export const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const reais = (cents: number) => currency.format(cents / 100);
export const quantidade = (valor: number) => valor.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
export const porcento = (valor: number) => `${valor.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
/** Centavos → "1.234,56", para preencher campo de valor. */
export const valorParaCampo = (cents: number) => (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export class RequestError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers }, cache: "no-store" });
  const body = await response.json().catch(() => ({})) as T & { error?: string; code?: string };
  if (!response.ok) throw new RequestError(body.error ?? "Não foi possível concluir a operação.", body.code);
  return body;
}

export const mensagemDe = (causa: unknown, padrao: string) => causa instanceof Error && causa.message ? causa.message : padrao;

export function moneyToCents(value: FormDataEntryValue | string | null) {
  // Mesmo leitor do financeiro: "1.500" é mil e quinhentos, não R$ 1,50.
  const amount = lerValorBrasileiro(String(value ?? ""));
  return amount === null ? 0 : Math.max(0, Math.round(amount * 100));
}

/** Campo `type="number"`: o navegador já entrega com ponto decimal ("0.125"), mesmo em
 *  pt-BR. Passar isso pelo leitor brasileiro lia o ponto como milhar — 0,125 m³ virava 125. */
export function inputNumber(value: FormDataEntryValue | null, fallback = 0) {
  const parsed = Number(String(value ?? "").trim());
  return String(value ?? "").trim() !== "" && Number.isFinite(parsed) ? parsed : fallback;
}

export const ehEtapa = (item: BudgetItem) => item.kind === "group";
export const etapasDe = (items: readonly BudgetItem[]) => items.filter(ehEtapa);
