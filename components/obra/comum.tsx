"use client";

import { LoaderCircle, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const reais = (centavos: number) => moeda.format(centavos / 100);
export const percentual = (valor: number, casas = 2) => `${valor.toLocaleString("pt-BR", { maximumFractionDigits: casas })}%`;
export const dataBr = (dia: string | null) => (dia ? dia.slice(0, 10).split("-").reverse().join("/") : "—");

/** "1.234,56" → 123456 centavos. Devolve null quando o texto não é um valor. */
export function centavosDe(texto: string): number | null {
  const limpo = texto.replace(/[R$\s.]/g, "").replace(",", ".");
  if (!limpo) return 0;
  const valor = Number(limpo);
  return Number.isFinite(valor) && valor >= 0 ? Math.round(valor * 100) : null;
}

export class ErroDeApi extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  } catch {
    throw new ErroDeApi("Sem conexão com o servidor. Nada foi salvo.", 0);
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new ErroDeApi(body.error ?? "Não foi possível concluir o pedido.", response.status);
  return body;
}

export function Carregando({ texto }: { texto: string }) {
  return <p role="status" className="flex items-center gap-2 py-8 text-sm text-drap-500"><LoaderCircle aria-hidden className="size-4 animate-spin" />{texto}</p>;
}

/** Falha de leitura: diz o que houve e deixa tentar de novo. Nunca mostra dado no lugar. */
export function Indisponivel({ titulo, mensagem, onRetry }: { titulo: string; mensagem: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-drap-200 bg-drap-50/70 p-4 text-sm">
      <TriangleAlert aria-hidden className="size-5 shrink-0 text-drap-500" />
      <div className="min-w-0 flex-1"><p className="font-medium text-drap-900">{titulo}</p><p className="mt-0.5 text-drap-500">{mensagem}</p></div>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>Tentar de novo</Button>
    </div>
  );
}
