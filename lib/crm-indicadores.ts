// Indicadores comerciais: a parte que é conta, separada do SQL para poder ser conferida.
//
// O banco devolve contagens e somas já restritas à empresa; aqui saem as razões. Onde não
// há base (nenhuma oportunidade encerrada, nenhuma ganha, nenhuma data), o resultado é
// `null` — a tela mostra "sem base", nunca zero inventado.

export type StageAggregate = { stage: string; count: number; valueCents: number; weightedCents: number };
export type ClosedAggregate = { won: number; lost: number; wonValueCents: number; wonCycleDaysSum: number | null };
export type LossReasonAggregate = { reason: string; count: number; valueCents: number };
export type SourceAggregate = { source: string; open: number; won: number; lost: number; wonValueCents: number };
export type OwnerAggregate = { ownerMemberId: string | null; ownerName: string | null; open: number; won: number; lost: number; wonValueCents: number };
export type ForecastAggregate = { month: string | null; count: number; weightedCents: number };

/** Razão em 0–1 com quatro casas, ou null quando o divisor é zero. */
export function ratio(part: number, whole: number) {
  return whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null;
}

export function conversionSummary(closed: ClosedAggregate) {
  const total = closed.won + closed.lost;
  return {
    won: closed.won,
    lost: closed.lost,
    closed: total,
    /** Ganhas ÷ encerradas no período. */
    rate: ratio(closed.won, total),
    averageTicketCents: closed.won > 0 ? Math.round(closed.wonValueCents / closed.won) : null,
    /** Dias entre a criação e o ganho, com uma casa. */
    averageCycleDays: closed.won > 0 && closed.wonCycleDaysSum !== null
      ? Math.max(0, Math.round((closed.wonCycleDaysSum / closed.won) * 10) / 10)
      : null,
    wonValueCents: closed.wonValueCents,
  };
}

export function sourceConversion(rows: SourceAggregate[]) {
  return rows.map((row) => ({ ...row, closed: row.won + row.lost, rate: ratio(row.won, row.won + row.lost) }));
}

export function ownerPerformance(rows: OwnerAggregate[]) {
  return rows.map((row) => ({ ...row, rate: ratio(row.won, row.won + row.lost) }));
}

/**
 * Previsão: valor ponderado das oportunidades abertas, pelo mês do próximo passo.
 * Sem nenhuma oportunidade aberta com data, não há previsão (`months: null`).
 */
export function forecast(rows: ForecastAggregate[]) {
  const dated = rows.filter((row): row is ForecastAggregate & { month: string } => Boolean(row.month))
    .sort((left, right) => left.month.localeCompare(right.month));
  const undated = rows.find((row) => !row.month);
  return {
    months: dated.length ? dated.map((row) => ({ month: row.month, count: row.count, weightedCents: row.weightedCents })) : null,
    undated: { count: undated?.count ?? 0, weightedCents: undated?.weightedCents ?? 0 },
  };
}

export function buildIndicators(input: {
  stages: StageAggregate[]; closed: ClosedAggregate; lossReasons: LossReasonAggregate[];
  sources: SourceAggregate[]; owners: OwnerAggregate[]; forecast: ForecastAggregate[];
}) {
  const open = input.stages.filter((row) => row.stage !== "won" && row.stage !== "lost");
  return {
    stages: input.stages,
    open: {
      count: open.reduce((sum, row) => sum + row.count, 0),
      valueCents: open.reduce((sum, row) => sum + row.valueCents, 0),
      weightedCents: open.reduce((sum, row) => sum + row.weightedCents, 0),
    },
    conversion: conversionSummary(input.closed),
    lossReasons: input.lossReasons,
    sources: sourceConversion(input.sources),
    owners: ownerPerformance(input.owners),
    forecast: forecast(input.forecast),
  };
}

export type CrmIndicators = ReturnType<typeof buildIndicators>;
