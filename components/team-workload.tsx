"use client";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { EditableTask } from "./tasks-workspace";

type Apontado = { memberId: string; minutes: number };
const horas = (minutos: number) => (minutos / 60).toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/**
 * Carga e horas da equipe: o que está estimado em aberto, o que foi apontado nos últimos
 * sete dias e quanto isso ocupa da capacidade semanal de cada pessoa.
 */
export function TeamWorkload({ members, tasks }: { members: { id: string; name: string; weeklyCapacityMinutes: number }[]; tasks: EditableTask[] }) {
  const [apontado, setApontado] = useState<Apontado[] | null>(null);
  const [estado, setEstado] = useState<"carregando" | "pronto" | "erro">("carregando");
  useEffect(() => {
    let vivo = true;
    fetch("/api/apontamentos", { cache: "no-store" })
      .then(async (response) => { if (!response.ok) throw new Error(); return response.json() as Promise<{ totals: { byMember: Apontado[] } }>; })
      .then((body) => { if (vivo) { setApontado(body.totals.byMember); setEstado("pronto"); } })
      .catch(() => { if (vivo) setEstado("erro"); });
    return () => { vivo = false; };
  }, []);

  return <Card className="overflow-hidden p-0">
    <div className="border-b px-4 py-3"><h2 className="font-medium">Carga e horas da equipe</h2><p className="mt-1 text-xs text-drap-500">Estimativa das tarefas em aberto e horas apontadas nos últimos 7 dias, contra a capacidade semanal de cada pessoa.{estado === "erro" ? " As horas apontadas não carregaram agora." : ""}</p></div>
    <div className="overflow-x-auto"><Table>
      <TableHeader><TableRow><TableHead>Pessoa</TableHead><TableHead className="text-right">Tarefas abertas</TableHead><TableHead className="text-right">Estimado em aberto</TableHead><TableHead className="text-right">Apontado em 7 dias</TableHead><TableHead className="min-w-44">Ocupação da semana</TableHead></TableRow></TableHeader>
      <TableBody>{members.map(member => {
        const assigned = tasks.filter(task => task.status !== "done" && task.assigneeMemberId === member.id);
        const minutes = assigned.reduce((sum, task) => sum + task.estimatedMinutes, 0);
        const semEstimativa = assigned.filter(task => !task.estimatedMinutes).length;
        const feito = apontado?.find((linha) => linha.memberId === member.id)?.minutes ?? 0;
        const ocupacao = member.weeklyCapacityMinutes > 0 ? Math.round((feito / member.weeklyCapacityMinutes) * 100) : null;
        return <TableRow key={member.id}>
          <TableCell className="font-medium">{member.name}</TableCell>
          <TableCell className="text-right tabular-nums">{assigned.length}{semEstimativa ? <span className="block text-xs font-normal text-drap-500">{semEstimativa} sem estimativa</span> : null}</TableCell>
          <TableCell className="text-right tabular-nums">{horas(minutes)} h</TableCell>
          <TableCell className="text-right tabular-nums">{estado === "pronto" ? `${horas(feito)} h` : estado === "carregando" ? "…" : "—"}</TableCell>
          <TableCell>{estado === "pronto" && ocupacao !== null ? <span className="flex items-center gap-2"><Progress className="h-1.5 flex-1" value={Math.min(100, ocupacao)} aria-label={`${member.name}: ${ocupacao}% da capacidade semanal`} /><span className={`w-24 shrink-0 text-right text-xs tabular-nums ${ocupacao > 100 ? "font-semibold text-destructive" : "text-drap-600"}`}>{ocupacao}% de {horas(member.weeklyCapacityMinutes)} h</span></span> : <span className="text-xs text-drap-500">{ocupacao === null ? "sem capacidade definida" : "—"}</span>}</TableCell>
        </TableRow>;
      })}</TableBody>
    </Table></div>
    <p className="border-t px-4 py-2 text-xs text-drap-500">Sem responsável: {tasks.filter(task => task.status !== "done" && !task.assigneeMemberId).length} tarefa(s).</p>
  </Card>;
}
