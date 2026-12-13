"use client";

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { percentual, reais } from "@/components/obra/comum";

export type MesDaCurva = {
  month: string;
  plannedCents: number | null; actualCents: number | null; plannedCumCents: number | null; actualCumCents: number | null;
  plannedPercent: number; actualPercent: number; plannedCumPercent: number; actualCumPercent: number | null;
};

const grafico = {
  previsto: { label: "Previsto acumulado", color: "var(--chart-3)" },
  realizado: { label: "Realizado acumulado", color: "var(--chart-1)" },
} satisfies ChartConfig;

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const rotuloDoMes = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1] ?? mes}/${mes.slice(2, 4)}`;

/** Curva S: previsto × realizado acumulados, em % da obra. A tabela abaixo traz o mês a mês. */
export function CurvaS({ months, hasValues }: { months: MesDaCurva[]; hasValues: boolean }) {
  const serie = months.map((mes) => ({ mes: rotuloDoMes(mes.month), previsto: mes.plannedCumPercent, realizado: mes.actualCumPercent }));
  return (
    <div className="space-y-4">
      <ChartContainer config={grafico} className="aspect-auto h-64 w-full">
        <LineChart data={serie} accessibilityLayer margin={{ left: 0, right: 12, top: 8 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="mes" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis domain={[0, 100]} tickLine={false} axisLine={false} width={44} tickFormatter={(valor: number) => `${valor}%`} />
          <ChartTooltip content={<ChartTooltipContent formatter={(valor, nome) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">{grafico[nome as keyof typeof grafico]?.label ?? nome}</span><span className="font-medium tabular-nums">{percentual(Number(valor), 1)}</span></span>} />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Line dataKey="previsto" type="monotone" stroke="var(--color-previsto)" strokeWidth={2} strokeDasharray="6 4" dot={false} />
          <Line dataKey="realizado" type="monotone" stroke="var(--color-realizado)" strokeWidth={2.5} dot={{ r: 3 }} connectNulls={false} />
        </LineChart>
      </ChartContainer>
      <Table>
        <TableHeader><TableRow>
          <TableHead>Mês</TableHead><TableHead className="text-right">Previsto</TableHead><TableHead className="text-right">Realizado</TableHead>
          <TableHead className="text-right">Previsto acum.</TableHead><TableHead className="text-right">Realizado acum.</TableHead>
        </TableRow></TableHeader>
        <TableBody>{months.map((mes) => {
          const valor = (centavos: number | null, pct: number | null) => pct === null ? "—" : hasValues && centavos !== null ? `${reais(centavos)} · ${percentual(pct, 1)}` : percentual(pct, 1);
          return <TableRow key={mes.month}>
            <TableCell>{rotuloDoMes(mes.month)}</TableCell>
            <TableCell className="text-right tabular-nums">{valor(mes.plannedCents, mes.plannedPercent)}</TableCell>
            <TableCell className="text-right tabular-nums">{mes.actualCumPercent === null ? "—" : valor(mes.actualCents, mes.actualPercent)}</TableCell>
            <TableCell className="text-right tabular-nums">{valor(mes.plannedCumCents, mes.plannedCumPercent)}</TableCell>
            <TableCell className="text-right tabular-nums">{valor(mes.actualCumCents, mes.actualCumPercent)}</TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>
    </div>
  );
}
