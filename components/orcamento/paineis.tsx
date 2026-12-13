"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, GitCompareArrows, LoaderCircle, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ClasseAbc, Comparacao, CurvaAbc, Inconsistencia, LinhaComparada, ResumoTipo } from "@/lib/orcamento-analise";

import { mensagemDe, porcento, quantidade, reais, requestJson, type Budget } from "./comum";

type Analise = { abc: CurvaAbc; costTypes: { costCents: number; totalCents: number; tipos: ResumoTipo[] }; issues: Inconsistencia[] };
type Carga<T> = { status: "loading" } | { status: "error"; error: string } | { status: "ok"; data: T };

/** Lê uma rota ao abrir o painel. Erro (403, 404, rede) vira estado da tela, com nova tentativa. */
function useCarga<T>(url: string | null, valida: (data: T) => boolean) {
  const [carga, setCarga] = useState<Carga<T> & { url?: string | null }>({ status: "loading" });
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setCarga({ status: "loading", url });
      requestJson<T>(url, { signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted) return;
          // Resposta fora do formato (rota ausente, versão antiga no ar) é erro, não tela quebrada.
          setCarga(valida(data) ? { status: "ok", data, url } : { status: "error", error: "O servidor respondeu em um formato inesperado.", url });
        })
        .catch((causa) => { if (!controller.signal.aborted) setCarga({ status: "error", error: mensagemDe(causa, "Não foi possível carregar."), url }); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
    // `valida` é uma função fixa de módulo em todos os usos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, tentativa]);
  // Resposta de outra versão nunca aparece enquanto a nova carrega.
  const atual: Carga<T> = carga.url === url ? carga : { status: "loading" };
  return { carga: atual, recarregar: () => setTentativa((n) => n + 1) };
}

function Estado<T>({ carga, recarregar, children }: { carga: Carga<T>; recarregar: () => void; children: (data: T) => ReactNode }) {
  if (carga.status === "loading") return <div className="grid min-h-56 place-items-center" role="status" aria-label="Carregando"><LoaderCircle className="animate-spin text-drap-600" /></div>;
  if (carga.status === "error") return <div role="alert" className="p-6"><p>{carga.error}</p><Button className="mt-3" variant="outline" onClick={recarregar}>Tentar novamente</Button></div>;
  return <>{children(carga.data)}</>;
}

function Numero({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="rounded-md border border-drap-200 bg-drap-50 p-4"><p className="text-xs font-medium text-drap-500">{label}</p><p className="metric-number mt-2 text-xl font-semibold text-drap-900">{value}</p>{hint ? <p className="mt-1 text-xs text-drap-500">{hint}</p> : null}</div>;
}

function Classe({ classe }: { classe: ClasseAbc }) {
  const cor = classe === "A" ? "border-drap-950 bg-drap-950 text-white" : classe === "B" ? "border-drap-600 bg-drap-600 text-white" : "border-drap-300 bg-drap-mist text-drap-950";
  return <Badge variant="outline" className={cor}>{classe}</Badge>;
}

const analiseValida = (data: Analise) => Array.isArray(data?.abc?.linhas) && Boolean(data.abc.classes) && Array.isArray(data.costTypes?.tipos) && Array.isArray(data.issues);
type Comparada = { comparison: Comparacao; base: Budget };
const comparacaoValida = (data: Comparada) => Boolean(data?.base) && Array.isArray(data.comparison?.changed) && Array.isArray(data.comparison.added) && Array.isArray(data.comparison.removed);

const semItens = <Empty className="min-h-56 border-0"><EmptyHeader><EmptyTitle>Sem itens para analisar</EmptyTitle><EmptyDescription>Inclua itens na aba Itens.</EmptyDescription></EmptyHeader></Empty>;

// ── Curva ABC ─────────────────────────────────────────────────────────────────────────

export function CurvaAbcPainel({ budget, onIrParaItem }: { budget: Budget; onIrParaItem: (itemId: string) => void }) {
  const { carga, recarregar } = useCarga<Analise>(`/api/budgets/${budget.id}/analysis`, analiseValida);
  return (
    <Estado carga={carga} recarregar={recarregar}>{({ abc }) => !abc.linhas.length ? semItens : (
      <div>
        <div className="grid gap-3 p-5 sm:grid-cols-3">
          {(["A", "B", "C"] as const).map((classe) => <Numero key={classe} label={`Classe ${classe} · ${abc.classes[classe].count} ${abc.classes[classe].count === 1 ? "item" : "itens"}`} value={reais(abc.classes[classe].totalCents)} hint={`${porcento(abc.classes[classe].sharePercent)} do total`} />)}
        </div>
        <p className="px-5 pb-3 text-xs text-drap-500">Itens do maior para o menor valor. A soma até 80% do total é classe A, até 95% é B e o restante é C.</p>
        <Table className="min-w-[720px]">
          <TableHeader><TableRow className="bg-drap-50"><TableHead className="pl-5">Nº</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Qtd.</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">% do total</TableHead><TableHead className="text-right">% acumulado</TableHead><TableHead className="pr-5">Classe</TableHead></TableRow></TableHeader>
          <TableBody>{abc.linhas.map((linha, indice) => (
            <TableRow key={linha.itemId}>
              <TableCell className="pl-5 tabular-nums text-drap-500">{indice + 1}</TableCell>
              <TableCell><Button variant="link" className="h-auto p-0 text-left font-medium whitespace-normal text-drap-900" onClick={() => onIrParaItem(linha.itemId)}>{linha.description}</Button><p className="text-xs text-drap-500">{linha.code || "Sem código"}</p></TableCell>
              <TableCell className="text-right tabular-nums">{quantidade(linha.quantity)} {linha.unit}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{reais(linha.totalCents)}</TableCell>
              <TableCell className="text-right tabular-nums">{porcento(linha.sharePercent)}</TableCell>
              <TableCell className="text-right tabular-nums">{porcento(linha.cumulativePercent)}</TableCell>
              <TableCell className="pr-5"><Classe classe={linha.classe} /></TableCell>
            </TableRow>
          ))}</TableBody>
        </Table>
      </div>
    )}</Estado>
  );
}

// ── Análise: tipos de custo e inconsistências ─────────────────────────────────────────

export function AnalisePainel({ budget, onIrParaItem }: { budget: Budget; onIrParaItem: (itemId: string) => void }) {
  const { carga, recarregar } = useCarga<Analise>(`/api/budgets/${budget.id}/analysis`, analiseValida);
  return (
    <Estado carga={carga} recarregar={recarregar}>{({ costTypes, issues, abc }) => !abc.linhas.length && !issues.length ? semItens : (
      <div className="grid gap-5 p-5 xl:grid-cols-2">
        <section aria-labelledby="analise-tipos">
          <h3 id="analise-tipos" className="text-sm font-semibold text-drap-950">Por tipo de custo</h3>
          <Table className="mt-3 min-w-[460px]">
            <TableHeader><TableRow className="bg-drap-50"><TableHead>Tipo</TableHead><TableHead className="text-right">Itens</TableHead><TableHead className="text-right">Custo</TableHead><TableHead className="text-right">Preço</TableHead><TableHead className="text-right">% do total</TableHead></TableRow></TableHeader>
            <TableBody>{costTypes.tipos.map((tipo) => (
              <TableRow key={tipo.costType}><TableCell className="font-medium">{tipo.label}</TableCell><TableCell className="text-right tabular-nums">{tipo.count}</TableCell><TableCell className="text-right tabular-nums">{reais(tipo.costCents)}</TableCell><TableCell className="text-right font-semibold tabular-nums">{reais(tipo.totalCents)}</TableCell><TableCell className="text-right tabular-nums">{porcento(tipo.sharePercent)}</TableCell></TableRow>
            ))}</TableBody>
          </Table>
        </section>
        <section aria-labelledby="analise-inconsistencias">
          <h3 id="analise-inconsistencias" className="text-sm font-semibold text-drap-950">Inconsistências <Badge variant="secondary">{issues.length}</Badge></h3>
          {issues.length ? (
            <ul className="mt-3 space-y-2">{issues.map((issue, indice) => (
              <li key={`${issue.type}-${issue.itemId}-${indice}`} className="flex items-start gap-3 rounded-md border border-drap-200 p-3">
                {issue.severity === "erro" ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-drap-danger" aria-label="Erro" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-drap-warning" aria-label="Aviso" />}
                <div className="min-w-0 flex-1"><p className="text-sm font-medium text-drap-900">{issue.itemDescription}</p><p className="text-xs text-drap-600">{issue.message}</p></div>
                <Button size="sm" variant="outline" onClick={() => onIrParaItem(issue.itemId)}>Ver item</Button>
              </li>
            ))}</ul>
          ) : <p className="mt-3 flex items-center gap-2 rounded-md border border-drap-200 bg-drap-50 p-3 text-sm text-drap-900"><CircleCheck className="size-4 text-drap-success" />Nenhuma inconsistência encontrada.</p>}
        </section>
      </div>
    )}</Estado>
  );
}

// ── Comparar versões ──────────────────────────────────────────────────────────────────

const sinal = (cents: number) => `${cents > 0 ? "+" : ""}${reais(cents)}`;

function Linhas({ titulo, linhas }: { titulo: string; linhas: LinhaComparada[] }) {
  if (!linhas.length) return null;
  return (
    <section>
      <h3 className="px-5 pt-5 text-sm font-semibold text-drap-950">{titulo} <Badge variant="secondary">{linhas.length}</Badge></h3>
      <Table className="mt-3 min-w-[560px]">
        <TableHeader><TableRow className="bg-drap-50"><TableHead className="pl-5">Item</TableHead><TableHead className="text-right">Qtd.</TableHead><TableHead className="text-right">Preço un.</TableHead><TableHead className="pr-5 text-right">Total</TableHead></TableRow></TableHeader>
        <TableBody>{linhas.map((linha) => <TableRow key={linha.itemId}><TableCell className="pl-5"><p className="font-medium text-drap-900">{linha.description}</p><p className="text-xs text-drap-500">{linha.code || "Sem código"}</p></TableCell><TableCell className="text-right tabular-nums">{quantidade(linha.quantity)} {linha.unit}</TableCell><TableCell className="text-right tabular-nums">{reais(linha.unitPriceCents)}</TableCell><TableCell className="pr-5 text-right font-semibold tabular-nums">{reais(linha.totalCents)}</TableCell></TableRow>)}</TableBody>
      </Table>
    </section>
  );
}

export function CompararPainel({ budget, budgets }: { budget: Budget; budgets: Budget[] }) {
  // Primeiro as outras versões do mesmo código, da mais nova para a mais antiga.
  const outras = useMemo(() => budgets.filter((outra) => outra.id !== budget.id).sort((a, b) => Number(b.code === budget.code) - Number(a.code === budget.code) || a.code.localeCompare(b.code, "pt-BR") || b.version - a.version), [budget.code, budget.id, budgets]);
  const anterior = outras.find((outra) => outra.code === budget.code && outra.version < budget.version) ?? outras[0];
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const baseId = escolhida && outras.some((outra) => outra.id === escolhida) ? escolhida : anterior?.id ?? null;
  const { carga, recarregar } = useCarga<Comparada>(baseId ? `/api/budgets/${budget.id}/compare?with=${encodeURIComponent(baseId)}` : null, comparacaoValida);

  if (!baseId) return <Empty className="min-h-56 border-0"><EmptyHeader><EmptyMedia variant="icon"><GitCompareArrows /></EmptyMedia><EmptyTitle>Só existe esta versão</EmptyTitle><EmptyDescription>Copie para uma nova versão e compare o que mudou.</EmptyDescription></EmptyHeader></Empty>;
  return (
    <div>
      <div className="flex flex-col gap-2 border-b p-5 sm:flex-row sm:items-center">
        <label htmlFor="comparar-base" className="text-sm font-medium">Comparar {budget.code} · v{budget.version} com</label>
        <NativeSelect id="comparar-base" value={baseId} onChange={(event) => setEscolhida(event.target.value)}>{outras.map((outra) => <option key={outra.id} value={outra.id}>{outra.code} · v{outra.version}{outra.code === budget.code ? "" : ` · ${outra.projectName ?? ""}`}</option>)}</NativeSelect>
      </div>
      <Estado carga={carga} recarregar={recarregar}>{({ comparison: c, base }) => (
        <div className="pb-5">
          <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-4">
            <Numero label={`Base · v${base.version}`} value={reais(c.baseTotalCents)} />
            <Numero label={`Esta versão · v${budget.version}`} value={reais(c.currentTotalCents)} />
            <Numero label="Diferença" value={sinal(c.differenceCents)} hint={c.baseTotalCents > 0 ? `${c.differencePercent > 0 ? "+" : ""}${porcento(c.differencePercent)}` : undefined} />
            <Numero label="Itens" value={`${c.changed.length} alterados`} hint={`${c.added.length} incluídos · ${c.removed.length} removidos · ${c.unchangedCount} iguais`} />
          </div>
          {!c.changed.length && !c.added.length && !c.removed.length ? <p className="mx-5 rounded-md border border-drap-200 bg-drap-50 p-3 text-sm text-drap-900">As duas versões têm os mesmos itens, quantidades e preços.</p> : null}
          {c.changed.length ? (
            <section>
              <h3 className="px-5 text-sm font-semibold text-drap-950">Alterados <Badge variant="secondary">{c.changed.length}</Badge></h3>
              <Table className="mt-3 min-w-[640px]">
                <TableHeader><TableRow className="bg-drap-50"><TableHead className="pl-5">Item</TableHead><TableHead className="text-right">Qtd.</TableHead><TableHead className="text-right">Preço un.</TableHead><TableHead className="pr-5 text-right">Diferença</TableHead></TableRow></TableHeader>
                <TableBody>{c.changed.map((linha) => (
                  <TableRow key={linha.after.itemId}>
                    <TableCell className="pl-5"><p className="font-medium text-drap-900">{linha.description}</p><p className="text-xs text-drap-500">{linha.code || "Sem código"}</p></TableCell>
                    <TableCell className="text-right tabular-nums">{linha.quantityChanged ? `${quantidade(linha.before.quantity)} → ${quantidade(linha.after.quantity)}` : quantidade(linha.after.quantity)} {linha.unit}</TableCell>
                    <TableCell className="text-right tabular-nums">{linha.priceChanged ? `${reais(linha.before.unitPriceCents)} → ${reais(linha.after.unitPriceCents)}` : reais(linha.after.unitPriceCents)}</TableCell>
                    <TableCell className="pr-5 text-right font-semibold tabular-nums">{sinal(linha.totalDeltaCents)}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            </section>
          ) : null}
          <Linhas titulo="Incluídos nesta versão" linhas={c.added} />
          <Linhas titulo="Removidos da base" linhas={c.removed} />
        </div>
      )}</Estado>
    </div>
  );
}
