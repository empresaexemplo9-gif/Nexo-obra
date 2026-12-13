"use client";

import { useState } from "react";

export type TimelineTask = {
  id: string; title: string; startsAt: string | null; dueAt: string | null; status: string;
  critical: boolean; slackDays: number | null;
};

export type TimelineGroup = { id: string; name: string; tasks: TimelineTask[] };

const dia = (valor: number) => new Date(valor).toLocaleDateString("pt-BR");

function planejada(task: TimelineTask) {
  if (!task.startsAt || !task.dueAt) return false;
  const inicio = Date.parse(task.startsAt);
  const fim = Date.parse(task.dueAt);
  return Number.isFinite(inicio) && Number.isFinite(fim) && fim >= inicio;
}

function Legenda({ className, label }: { className: string; label: string }) {
  return <span className="flex items-center gap-1.5"><span className={`inline-block h-2.5 w-4 rounded-sm ${className}`} aria-hidden />{label}</span>;
}

/**
 * Linha do tempo das tarefas com início e prazo, agrupada por projeto e sempre à vista.
 * A escala é uma só para todos os projetos; a linha vertical marca hoje.
 */
export function ScheduleTimeline({ groups }: { groups: TimelineGroup[] }) {
  const [now] = useState(() => Date.now());
  const visiveis = groups.map((group) => ({ ...group, tasks: group.tasks.filter(planejada) })).filter((group) => group.tasks.length);
  const todas = visiveis.flatMap((group) => group.tasks);
  if (!todas.length) {
    return <section aria-label="Linha do tempo" className="rounded-md border border-dashed border-drap-200 bg-white p-5 text-sm text-drap-500">Defina início e prazo das tarefas para ver a linha do tempo.</section>;
  }
  const min = Math.min(...todas.map((task) => Date.parse(task.startsAt!)));
  const max = Math.max(...todas.map((task) => Date.parse(task.dueAt!)));
  const span = Math.max(86_400_000, max - min);
  const hojeNaEscala = now >= min && now <= max;
  const hoje = (now - min) / span * 100;

  return (
    <section aria-label="Linha do tempo" className="rounded-md border bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 className="font-semibold text-drap-950">Linha do tempo</h2>
        <p className="text-xs text-drap-500">{dia(min)} a {dia(max)} · {hojeNaEscala ? `hoje, ${dia(now)}, na linha vertical` : `hoje (${dia(now)}) está fora deste período`}</p>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-drap-600">
        <Legenda className="bg-drap-danger" label="Caminho crítico" />
        <Legenda className="bg-drap-accent" label="Com folga" />
        <Legenda className="bg-drap-success" label="Concluída" />
      </div>
      <div className="mt-4 overflow-x-auto">
        <div className="min-w-[520px] space-y-5">
          {visiveis.map((group) => (
            <div key={group.id}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.12em] text-drap-500">{group.name}</h3>
              <ul className="space-y-1.5">
                {group.tasks.map((task) => {
                  const inicio = Date.parse(task.startsAt!);
                  const fim = Date.parse(task.dueAt!);
                  const feita = task.status === "done";
                  const critica = task.critical && !feita;
                  const folga = feita ? "concluída" : critica ? "crítica" : task.slackDays === null ? "sem folga calculada" : `folga de ${task.slackDays} d`;
                  return (
                    <li key={task.id} className="grid grid-cols-[minmax(120px,200px)_1fr] items-center gap-3">
                      <span className="min-w-0">
                        <span className={`block truncate text-xs ${critica ? "font-semibold text-drap-950" : "text-drap-800"}`} title={task.title}>{task.title}</span>
                        <span className={`block text-[11px] ${critica ? "text-drap-danger" : "text-drap-500"}`}>{folga}</span>
                      </span>
                      <div className="relative h-7 rounded bg-drap-50">
                        <div
                          className={`absolute inset-y-0 min-w-1 rounded ${feita ? "bg-drap-success" : critica ? "bg-drap-danger" : "bg-drap-accent"}`}
                          style={{ left: `${(inicio - min) / span * 100}%`, width: `${Math.max(0.4, (fim - inicio) / span * 100)}%` }}
                          role="img" aria-label={`${task.title}: ${dia(inicio)} a ${dia(fim)}, ${folga}`}
                        />
                        {hojeNaEscala ? <span className="absolute inset-y-[-3px] w-0.5 bg-drap-950" style={{ left: `${hoje}%` }} aria-hidden /> : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
