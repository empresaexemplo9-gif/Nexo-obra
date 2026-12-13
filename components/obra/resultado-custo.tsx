"use client";

import { useCallback, useEffect, useState } from "react";
import { Scale } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Carregando, Indisponivel, pedir, percentual, reais } from "@/components/obra/comum";

type Resultado = {
  physical: { stages: number; measurements: number; progressPercent: number | null; plannedCents: number | null; measuredCents: number | null };
  budget: null | { approved: null | { id: string; code: string; version: number; directCostCents: number; totalCents: number; approvedAt: string | null }; reason: string | null };
  purchases: null | { committedCents: number; committedCount: number; committedWithoutValue: number; toBuyCount: number };
  directCostBalanceCents: number | null;
};

function Linha({ rotulo, valor, nota }: { rotulo: string; valor: string; nota?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-drap-100 py-2.5 last:border-0">
      <dt className="text-sm text-drap-600">{rotulo}</dt>
      <dd className="text-right"><span className="metric-number font-semibold text-drap-950">{valor}</span>{nota ? <span className="block text-xs font-normal text-drap-500">{nota}</span> : null}</dd>
    </div>
  );
}

/** Previsto × realizado de custo da obra: orçamento aprovado, compras fechadas e avanço medido. */
export function ResultadoCusto({ projectId }: { projectId: string }) {
  const [dados, setDados] = useState<Resultado | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro("");
    try { setDados(await pedir<Resultado>(`/api/projects/${encodeURIComponent(projectId)}/resultado`)); }
    catch (causa) { setDados(null); setErro(causa instanceof Error ? causa.message : "Não foi possível carregar o resultado."); }
    finally { setCarregando(false); }
  }, [projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void carregar(), 0);
    return () => window.clearTimeout(timer);
  }, [carregar]);

  const aprovado = dados?.budget?.approved ?? null;
  const compras = dados?.purchases ?? null;
  const comprometidoPct = aprovado && compras && aprovado.directCostCents > 0 ? compras.committedCents / aprovado.directCostCents * 100 : null;
  const executado = dados?.physical.progressPercent ?? null;

  return (
    <Card className="workspace-card border-border lg:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Scale className="size-5 text-drap-600" />Previsto × realizado</CardTitle>
        <p className="text-xs leading-5 text-drap-500">Custo desta obra: orçamento aprovado, compras fechadas e avanço medido. Mão de obra e lançamentos do financeiro não entram nas compras.</p>
      </CardHeader>
      <CardContent>
        {carregando ? <Carregando texto="Carregando previsto × realizado…" />
          : erro || !dados ? <Indisponivel titulo="Previsto × realizado indisponível" mensagem={erro || "Sem resposta do servidor."} onRetry={() => void carregar()} />
          : <div className="grid gap-x-10 gap-y-6 lg:grid-cols-3">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-drap-500">Previsto</h3>
              {dados.budget === null ? <p className="mt-3 text-sm text-drap-500">Sem acesso: seu perfil não lê Orçamentos.</p>
                : aprovado ? <dl className="mt-1">
                  <Linha rotulo="Custo direto" valor={reais(aprovado.directCostCents)} nota={`Orçamento ${aprovado.code} v${aprovado.version}`} />
                  <Linha rotulo="Preço aprovado" valor={reais(aprovado.totalCents)} />
                </dl>
                : <p className="mt-3 text-sm text-drap-500">{dados.budget.reason} Sem ele não há previsto para comparar.</p>}
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-drap-500">Compras</h3>
              {compras === null ? <p className="mt-3 text-sm text-drap-500">Sem acesso: seu perfil não lê Compras.</p>
                : <dl className="mt-1">
                  <Linha rotulo="Comprometido" valor={reais(compras.committedCents)} nota={`${compras.committedCount} pedido(s) comprado(s)${compras.committedWithoutValue ? ` · ${compras.committedWithoutValue} sem valor registrado` : ""}`} />
                  <Linha rotulo="A comprar" valor={`${compras.toBuyCount} pedido(s)`} nota="Ainda sem valor fechado" />
                  {dados.directCostBalanceCents !== null ? <Linha rotulo="Saldo do custo direto" valor={reais(dados.directCostBalanceCents)} nota={dados.directCostBalanceCents < 0 ? "Compras acima do custo direto previsto" : "Previsto menos comprometido"} /> : null}
                </dl>}
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-drap-500">Avanço físico</h3>
              {executado === null ? <p className="mt-3 text-sm text-drap-500">Sem etapas cadastradas: não há avanço medido.</p>
                : <dl className="mt-1">
                  <Linha rotulo="Executado" valor={percentual(executado)} nota={`${dados.physical.measurements} medição(ões) em ${dados.physical.stages} etapa(s)`} />
                  {dados.physical.measuredCents !== null && dados.physical.plannedCents ? <Linha rotulo="Valor medido" valor={reais(dados.physical.measuredCents)} nota={`de ${reais(dados.physical.plannedCents)} previstos nas etapas`} /> : null}
                </dl>}
              {executado !== null && comprometidoPct !== null ? <div className="mt-4 space-y-3 text-xs text-drap-600">
                <div><div className="mb-1 flex justify-between"><span>Executado</span><span className="tabular-nums">{percentual(executado, 1)}</span></div><Progress value={Math.min(100, executado)} aria-label="Avanço físico executado" className="h-2" /></div>
                <div><div className="mb-1 flex justify-between"><span>Comprometido do custo direto</span><span className="tabular-nums">{percentual(comprometidoPct, 1)}</span></div><Progress value={Math.min(100, comprometidoPct)} aria-label="Custo direto comprometido em compras" className="h-2" /></div>
              </div> : null}
            </div>
          </div>}
      </CardContent>
    </Card>
  );
}
