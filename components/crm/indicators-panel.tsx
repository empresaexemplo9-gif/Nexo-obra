"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LOST_STAGE, WON_STAGE, sourceLabel, stageLabel, stageOrder } from "@/lib/crm";
import type { CrmIndicators } from "@/lib/crm-indicadores";

import { Loading, SectionTitle, api, errorText, money, percent } from "./shared";

// Indicadores comerciais. Os números vêm prontos do servidor, calculados sobre todas as
// oportunidades da empresa; aqui só se escolhe o período e se lê o resultado.

type Indicators = CrmIndicators & { period: { desde: string | null; ate: string | null } };

const day = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

const funnelChart = { valor: { label: "Valor estimado", color: "var(--chart-1)" }, ponderado: { label: "Valor ponderado", color: "var(--chart-3)" } } satisfies ChartConfig;
const sourceChart = { taxa: { label: "Conversão", color: "var(--chart-1)" } } satisfies ChartConfig;

const monthLabel = (month: string) => {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index - 1, 1)).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
};
const thousands = (value: number) => (value >= 1000 ? `${Math.round(value / 1000)} mil` : String(value));

export function IndicatorsPanel() {
  const [range, setRange] = useState(() => {
    const today = new Date();
    return { desde: day(new Date(today.getFullYear(), 0, 1)), ate: day(today) };
  });
  const [data, setData] = useState<Indicators | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (desde: string, ate: string) => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams();
      if (desde) params.set("desde", desde);
      if (ate) params.set("ate", ate);
      setData(await api<Indicators>(`/api/crm/indicadores?${params.toString()}`));
    } catch (cause) { setError(errorText(cause, "Não foi possível calcular os indicadores.")); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(range.desde, range.ate); }, 0);
    return () => window.clearTimeout(timer);
    // Só na abertura: depois disso o período é aplicado pelo botão.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = { desde: String(form.get("desde") ?? ""), ate: String(form.get("ate") ?? "") };
    if (next.desde && next.ate && next.desde > next.ate) { setError("O fim do período vem depois do início."); return; }
    setRange(next);
    void load(next.desde, next.ate);
  }

  const filter = (
    <form onSubmit={apply} className="flex flex-wrap items-end gap-3">
      <div className="space-y-1.5"><Label htmlFor="indicadores-desde">Encerradas desde</Label><Input id="indicadores-desde" name="desde" type="date" defaultValue={range.desde} className="w-40" /></div>
      <div className="space-y-1.5"><Label htmlFor="indicadores-ate">até</Label><Input id="indicadores-ate" name="ate" type="date" defaultValue={range.ate} className="w-40" /></div>
      <Button type="submit" variant="outline" disabled={loading}>Aplicar período</Button>
      <p className="basis-full text-xs text-drap-500">O período vale para ganhas e perdidas, pela data de encerramento. As abertas são sempre a situação de agora.</p>
    </form>
  );

  if (loading && !data) return <div className="space-y-4">{filter}<Loading>Calculando indicadores…</Loading></div>;
  if (error && !data) return <div className="space-y-4">{filter}<p role="alert" className="text-sm text-drap-700">{error}</p><Button variant="outline" onClick={() => void load(range.desde, range.ate)}>Tentar novamente</Button></div>;
  if (!data) return null;

  const byStage = new Map(data.stages.map((row) => [row.stage, row]));
  const stages = stageOrder(data.stages.map((row) => row.stage)).map((stage) => byStage.get(stage) ?? { stage, count: 0, valueCents: 0, weightedCents: 0 });
  const funnel = stages.filter((row) => row.stage !== LOST_STAGE).map((row) => ({ etapa: stageLabel(row.stage), valor: row.valueCents / 100, ponderado: row.weightedCents / 100 }));
  const empty = data.stages.length === 0;
  const withRate = data.sources.filter((row) => row.rate !== null);
  const sourceBars = withRate.map((row) => ({ origem: sourceLabel(row.source), taxa: Math.round((row.rate ?? 0) * 1000) / 10 }));
  const { conversion } = data;

  const summary: [string, string, string][] = [
    ["Taxa de conversão", percent(conversion.rate), conversion.closed ? `${conversion.won} ganhas de ${conversion.closed} encerradas` : "Nenhuma oportunidade encerrada no período"],
    ["Ticket médio das ganhas", conversion.averageTicketCents === null ? "Sem base" : money(conversion.averageTicketCents), conversion.won ? `${money(conversion.wonValueCents)} ganhos no período` : "Nenhuma ganha no período"],
    ["Ciclo médio até o ganho", conversion.averageCycleDays === null ? "Sem base" : `${conversion.averageCycleDays.toLocaleString("pt-BR")} dias`, "Da criação ao ganho"],
    ["Em aberto, ponderado", money(data.open.weightedCents), `${data.open.count} abertas · ${money(data.open.valueCents)} estimados`],
  ];

  return (
    <div className="space-y-6" aria-busy={loading}>
      {filter}
      {error ? <p role="alert" className="text-sm text-drap-700">{error}</p> : null}
      {empty ? <p className="py-6 text-sm text-drap-500">Nenhuma oportunidade aberta nem encerrada neste período.</p> : (
        <>
          <dl className="grid gap-x-6 gap-y-4 border-y border-drap-200 py-4 sm:grid-cols-2 xl:grid-cols-4">
            {summary.map(([label, value, note]) => (
              <div key={label} className="min-w-0"><dt className="text-sm text-drap-500">{label}</dt><dd className="metric-number mt-1 text-2xl font-semibold text-drap-950">{value}</dd><dd className="mt-0.5 text-xs text-drap-500">{note}</dd></div>
            ))}
          </dl>

          <div className="grid gap-8 xl:grid-cols-2">
            <section className="min-w-0 space-y-3">
              <SectionTitle>Funil por etapa</SectionTitle>
              <ChartContainer config={funnelChart} className="aspect-auto h-64 w-full">
                <BarChart data={funnel} accessibilityLayer>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="etapa" tickLine={false} axisLine={false} tickMargin={8} interval={0} />
                  <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={thousands} />
                  <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">{funnelChart[name as keyof typeof funnelChart]?.label ?? name}</span><span className="font-medium tabular-nums">{money(Number(value) * 100)}</span></span>} />} />
                  <Bar dataKey="valor" fill="var(--color-valor)" radius={2} />
                  <Bar dataKey="ponderado" fill="var(--color-ponderado)" radius={2} />
                </BarChart>
              </ChartContainer>
              <Table>
                <TableHeader><TableRow><TableHead>Etapa</TableHead><TableHead className="text-right">Qtd.</TableHead><TableHead className="text-right">Valor</TableHead><TableHead className="text-right">Ponderado</TableHead></TableRow></TableHeader>
                <TableBody>{stages.map((row) => (
                  <TableRow key={row.stage}><TableCell>{stageLabel(row.stage)}</TableCell><TableCell className="text-right tabular-nums">{row.count}</TableCell><TableCell className="text-right tabular-nums">{money(row.valueCents)}</TableCell><TableCell className="text-right tabular-nums">{row.stage === WON_STAGE || row.stage === LOST_STAGE ? "—" : money(row.weightedCents)}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </section>

            <section className="min-w-0 space-y-3">
              <SectionTitle>Conversão por origem</SectionTitle>
              {sourceBars.length ? (
                <ChartContainer config={sourceChart} className="aspect-auto h-64 w-full">
                  <BarChart data={sourceBars} accessibilityLayer>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="origem" tickLine={false} axisLine={false} tickMargin={8} interval={0} />
                    <YAxis tickLine={false} axisLine={false} width={48} domain={[0, 100]} tickFormatter={(value: number) => `${value}%`} />
                    <ChartTooltip content={<ChartTooltipContent formatter={(value) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">Conversão</span><span className="font-medium tabular-nums">{Number(value).toLocaleString("pt-BR")}%</span></span>} />} />
                    <Bar dataKey="taxa" fill="var(--color-taxa)" radius={2} />
                  </BarChart>
                </ChartContainer>
              ) : <p className="py-4 text-sm text-drap-500">Sem base: nenhuma oportunidade encerrada no período.</p>}
              <Table>
                <TableHeader><TableRow><TableHead>Origem</TableHead><TableHead className="text-right">Abertas</TableHead><TableHead className="text-right">Ganhas</TableHead><TableHead className="text-right">Perdidas</TableHead><TableHead className="text-right">Conversão</TableHead></TableRow></TableHeader>
                <TableBody>{data.sources.map((row) => (
                  <TableRow key={row.source}><TableCell>{sourceLabel(row.source)}</TableCell><TableCell className="text-right tabular-nums">{row.open}</TableCell><TableCell className="text-right tabular-nums">{row.won}</TableCell><TableCell className="text-right tabular-nums">{row.lost}</TableCell><TableCell className="text-right tabular-nums">{percent(row.rate)}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </section>

            <section className="min-w-0 space-y-3">
              <SectionTitle>Desempenho por responsável</SectionTitle>
              <Table>
                <TableHeader><TableRow><TableHead>Responsável</TableHead><TableHead className="text-right">Abertas</TableHead><TableHead className="text-right">Ganhas</TableHead><TableHead className="text-right">Perdidas</TableHead><TableHead className="text-right">Valor ganho</TableHead></TableRow></TableHeader>
                <TableBody>{data.owners.map((row) => (
                  <TableRow key={row.ownerMemberId ?? "sem"}><TableCell>{row.ownerName ?? (row.ownerMemberId ? "Responsável removido" : "Sem responsável")}</TableCell><TableCell className="text-right tabular-nums">{row.open}</TableCell><TableCell className="text-right tabular-nums">{row.won}</TableCell><TableCell className="text-right tabular-nums">{row.lost}</TableCell><TableCell className="text-right tabular-nums">{money(row.wonValueCents)}</TableCell></TableRow>
                ))}</TableBody>
              </Table>
            </section>

            <section className="min-w-0 space-y-3">
              <SectionTitle>Motivos de perda</SectionTitle>
              {data.lossReasons.length ? (
                <Table>
                  <TableHeader><TableRow><TableHead>Motivo</TableHead><TableHead className="text-right">Perdidas</TableHead><TableHead className="text-right">Valor</TableHead></TableRow></TableHeader>
                  <TableBody>{data.lossReasons.map((row) => (
                    <TableRow key={row.reason}><TableCell className="whitespace-normal break-words">{row.reason || "Sem motivo informado"}</TableCell><TableCell className="text-right tabular-nums">{row.count}</TableCell><TableCell className="text-right tabular-nums">{money(row.valueCents)}</TableCell></TableRow>
                  ))}</TableBody>
                </Table>
              ) : <p className="py-4 text-sm text-drap-500">Nenhuma oportunidade perdida no período.</p>}
            </section>

            <section className="min-w-0 space-y-3 xl:col-span-2">
              <SectionTitle>Previsão pelo mês do próximo passo</SectionTitle>
              {data.forecast.months ? (
                <Table>
                  <TableHeader><TableRow><TableHead>Mês</TableHead><TableHead className="text-right">Oportunidades</TableHead><TableHead className="text-right">Valor ponderado</TableHead></TableRow></TableHeader>
                  <TableBody>{data.forecast.months.map((row) => (
                    <TableRow key={row.month}><TableCell className="first-letter:uppercase">{monthLabel(row.month)}</TableCell><TableCell className="text-right tabular-nums">{row.count}</TableCell><TableCell className="text-right tabular-nums">{money(row.weightedCents)}</TableCell></TableRow>
                  ))}</TableBody>
                </Table>
              ) : <p className="py-4 text-sm text-drap-500">Sem base: nenhuma oportunidade aberta tem data de próximo passo.</p>}
              {data.forecast.undated.count ? <p className="text-xs text-drap-500">{data.forecast.undated.count} {data.forecast.undated.count === 1 ? "oportunidade aberta está" : "oportunidades abertas estão"} sem data de próximo passo ({money(data.forecast.undated.weightedCents)} ponderados) e {data.forecast.undated.count === 1 ? "fica" : "ficam"} fora da previsão.</p> : null}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
