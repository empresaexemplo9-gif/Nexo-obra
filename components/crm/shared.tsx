"use client";

import { activityKindLabels, type ActivityKind } from "@/lib/crm";

// Tipos e utilitários das telas do CRM. Nada aqui guarda dado: tudo vem da API.

export type Client = { id: string; name: string; email?: string | null; phone?: string | null; document?: string | null };
export type Member = { id: string; name: string };
export type Opportunity = {
  id: string; clientId: string | null; clientName: string | null; title: string; stage: string;
  estimatedValueCents: number; probabilityPercent: number; ownerMemberId: string | null;
  ownerName: string | null; nextAction: string | null; nextActionAt: string | null;
  wonProjectId: string | null; wonProjectName: string | null; lostReason: string | null;
  source?: string; createdAt?: string; updatedAt?: string;
};
export type Activity = {
  id: string; opportunityId: string | null; opportunityTitle: string | null; kind: string;
  summary: string; occurredAt: string; authorName: string;
};

type ErrorBody = { error?: string; details?: Record<string, string[] | undefined> };

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...init?.headers }, cache: "no-store" });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({})) as ErrorBody;
  if (!response.ok) throw new Error(body.details?.lostReason?.[0] ?? body.error ?? "Não foi possível concluir a operação.");
  return body as T;
}

export const errorText = (cause: unknown, fallback: string) => (cause instanceof Error && cause.message ? cause.message : fallback);

export function money(cents: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

export function dateTime(value: string | number | null | undefined, empty = "Sem data") {
  if (value === null || value === undefined || value === "") return empty;
  // O banco grava "AAAA-MM-DD HH:MM:SS" em UTC, sem fuso; o navegador leria como hora local.
  const date = new Date(typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}Z` : value);
  return Number.isNaN(date.getTime()) ? empty : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function percent(rate: number | null) {
  return rate === null ? "Sem base" : `${(rate * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}

const kindLabel = (kind: string) => activityKindLabels[kind as ActivityKind] ?? kind;

/** Linha do tempo de contatos, do mais recente para o mais antigo. */
export function ActivityTimeline({ activities, showOpportunity = false }: { activities: Activity[]; showOpportunity?: boolean }) {
  return (
    <ol className="space-y-3 border-l border-drap-200 pl-4">
      {activities.map((activity) => (
        <li key={activity.id} className="relative">
          <span aria-hidden="true" className="absolute -left-[1.3rem] top-1.5 size-2 rounded-full bg-drap-600" />
          <p className="text-xs text-drap-500">
            <span className="font-medium text-drap-800">{kindLabel(activity.kind)}</span> · {dateTime(activity.occurredAt)} · {activity.authorName}
          </p>
          <p className="mt-0.5 whitespace-pre-line break-words text-sm leading-6 text-drap-950">{activity.summary}</p>
          {showOpportunity && activity.opportunityTitle ? <p className="text-xs text-drap-500">{activity.opportunityTitle}</p> : null}
        </li>
      ))}
    </ol>
  );
}

export function SectionTitle({ children, count }: { children: React.ReactNode; count?: number }) {
  return <h2 className="flex items-baseline gap-2 border-b border-drap-200 pb-2 text-sm font-semibold text-drap-950">{children}{count === undefined ? null : <span className="text-xs font-normal text-drap-500">{count}</span>}</h2>;
}

export function Loading({ children }: { children: React.ReactNode }) {
  return <p role="status" className="py-6 text-sm text-drap-500">{children}</p>;
}
