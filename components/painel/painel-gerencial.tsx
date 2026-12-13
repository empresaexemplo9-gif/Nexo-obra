"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, CircleAlert, Info, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Painel, PainelAlerta } from "@/lib/painel";

type Opcao = { id: string; name: string };
type Resposta = { painel: Painel & { truncado: string[] } };

const reais = (centavos: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(centavos / 100);
const pct = (valor: number | null) => valor === null ? "—" : `${valor}%`;
const dataBr = (dia: string | null) => dia ? dia.split("-").reverse().join("/") : "—";
const mesBr = (mes: string) => { const [ano, m] = mes.split("-"); return `${["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][Number(m) - 1]}/${ano.slice(2)}`; };
const ETAPAS: Record<string, string> = { new: "Novo", qualified: "Qualificado", proposal: "Proposta", negotiation: "Negociação" };
const PERIODOS = [{ dias: "30", rotulo: "Últimos 30 dias" }, { dias: "90", rotulo: "Últimos 90 dias" }, { dias: "180", rotulo: "Últimos 6 meses" }, { dias: "365", rotulo: "Últimos 12 meses" }];
const TODOS = "todos";

const grafico = {
  contratado: { label: "Contratado (propostas aceitas)", color: "var(--drap-accent)" },
  comprado: { label: "Comprado (pedidos)", color: "var(--drap-ink)" },
} satisfies ChartConfig;

function Numero({ rotulo, valor, detalhe, atencao = false }: { rotulo: string; valor: string; detalhe?: string; atencao?: boolean }) {
  return <div className="min-w-0 border-l border-border px-4 py-3 first:border-l-0 max-sm:border-l-0 max-sm:border-t max-sm:first:border-t-0" data-attention={atencao || undefined}>
    <dt className="truncate text-xs text-muted-foreground">{rotulo}</dt>
    <dd className={`metric-number mt-1 text-2xl leading-tight ${atencao ? "text-destructive" : "text-drap-950"}`}>{valor}</dd>
    {detalhe ? <p className="mt-0.5 truncate text-xs text-muted-foreground">{detalhe}</p> : null}
  </div>;
}

function Bloco({ titulo, acao, onAbrir, children }: { titulo: string; acao?: string; onAbrir?: () => void; children: React.ReactNode }) {
  return <section className="min-w-0 rounded border border-border bg-card" aria-label={titulo}>
    <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
      <h3 className="text-sm font-semibold text-drap-950">{titulo}</h3>
      {acao && onAbrir ? <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onAbrir}>{acao}<ArrowUpRight aria-hidden="true" /></Button> : null}
    </header>
    {children}
  </section>;
}

const iconeDoAlerta = { critico: CircleAlert, atencao: TriangleAlert, info: Info } as const;
const corDoAlerta = { critico: "text-destructive", atencao: "text-amber-700", info: "text-drap-500" } as const;
const rotuloDoAlerta = { critico: "Crítico", atencao: "Atenção", info: "Aviso" } as const;

/**
 * Painel gerencial da Visão geral. Tudo vem de `/api/overview`, calculado no servidor
 * sobre os registros reais; bloco de módulo sem permissão simplesmente não aparece.
 */
export function PainelGerencial({ projetos, membros, onAbrir }: {
  projetos: Opcao[]; membros: Opcao[];
  /** Leva ao módulo dono do registro; com `projectId`, à central da obra. */
  onAbrir: (modulo: string, alvo?: { projectId?: string | null; termo?: string }) => void;
}) {
  const [dias, setDias] = useState("90");
  const [projectId, setProjectId] = useState(TODOS);
  const [memberId, setMemberId] = useState(TODOS);
  const [painel, setPainel] = useState<Resposta["painel"] | null>(null);
  const [estado, setEstado] = useState<"carregando" | "pronto" | "erro" | "indisponivel">("carregando");
  const [erro, setErro] = useState("");
  const pedido = useRef(0);

  const carregar = useCallback(async () => {
    const numero = ++pedido.current;
    setEstado((atual) => atual === "pronto" ? atual : "carregando");
    const filtros = new URLSearchParams({ dias });
    if (projectId !== TODOS) filtros.set("projectId", projectId);
    if (memberId !== TODOS) filtros.set("memberId", memberId);
    try {
      const resposta = await fetch(`/api/overview?${filtros}`, { cache: "no-store" });
      const corpo = await resposta.json().catch(() => ({})) as Partial<Resposta> & { error?: string; code?: string };
      if (numero !== pedido.current) return;
      // Na demonstração pública esta rota não é emulada: o painel some em vez de mostrar erro.
      if (corpo.code === "demonstracao") { setEstado("indisponivel"); return; }
      if (!resposta.ok || !corpo.painel) throw new Error(corpo.error ?? "Não foi possível carregar os indicadores.");
      setPainel(corpo.painel); setEstado("pronto");
    } catch (causa) {
      if (numero !== pedido.current) return;
      setErro(causa instanceof Error ? causa.message : "Não foi possível carregar os indicadores."); setEstado("erro");
    }
  }, [dias, projectId, memberId]);
  useEffect(() => { const espera = window.setTimeout(() => { void carregar(); }, 0); return () => window.clearTimeout(espera); }, [carregar]);

  if (estado === "indisponivel") return null;

  const serie = (painel?.serie ?? []).map((mes) => ({ mes: mesBr(mes.mes), contratado: (mes.contratadoCents ?? 0) / 100, comprado: (mes.compradoCents ?? 0) / 100 }));
  const temSerie = Boolean(painel && (painel.propostas || painel.custos)) && serie.some((mes) => mes.contratado > 0 || mes.comprado > 0);
  const abrirAlerta = (alerta: PainelAlerta) => {
    if (alerta.modulo === "projects") onAbrir("projects", { projectId: alerta.entidadeId });
    else if (alerta.id.startsWith("custo-")) onAbrir("projects", { projectId: alerta.entidadeId });
    else onAbrir(alerta.modulo);
  };

  return <section className="space-y-4" aria-labelledby="painel-gerencial-titulo">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="eyebrow">Indicadores</p><h2 id="painel-gerencial-titulo" className="display-heading text-2xl text-drap-950">Painel gerencial</h2></div>
      <div className="flex flex-wrap items-center gap-2">
        <Select value={dias} onValueChange={setDias}><SelectTrigger aria-label="Período" className="h-9 w-44 bg-white"><SelectValue /></SelectTrigger><SelectContent>{PERIODOS.map((periodo) => <SelectItem key={periodo.dias} value={periodo.dias}>{periodo.rotulo}</SelectItem>)}</SelectContent></Select>
        {projetos.length ? <Select value={projectId} onValueChange={setProjectId}><SelectTrigger aria-label="Projeto ou obra" className="h-9 w-52 bg-white"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={TODOS}>Todas as obras e projetos</SelectItem>{projetos.map((projeto) => <SelectItem key={projeto.id} value={projeto.id}>{projeto.name}</SelectItem>)}</SelectContent></Select> : null}
        {membros.length ? <Select value={memberId} onValueChange={setMemberId}><SelectTrigger aria-label="Responsável" className="h-9 w-48 bg-white"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={TODOS}>Todos os responsáveis</SelectItem>{membros.map((membro) => <SelectItem key={membro.id} value={membro.id}>{membro.name}</SelectItem>)}</SelectContent></Select> : null}
        <Button variant="outline" size="icon" className="size-9 bg-white" aria-label="Atualizar indicadores" onClick={() => void carregar()}><RefreshCw aria-hidden="true" /></Button>
      </div>
    </div>

    {estado === "carregando" && !painel ? <div className="grid gap-4 lg:grid-cols-3" aria-busy="true" aria-label="Carregando indicadores"><Skeleton className="h-40" /><Skeleton className="h-40" /><Skeleton className="h-40" /></div> : null}
    {estado === "erro" ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"><span>{erro}</span><Button size="sm" variant="outline" onClick={() => void carregar()}>Tentar novamente</Button></div> : null}

    {painel && estado !== "erro" ? <>
      {painel.truncado.length ? <p role="status" className="rounded border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900">Há registros demais para somar todos ({painel.truncado.join(", ")}): os números destes blocos consideram os 5.000 mais recentes.</p> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Bloco titulo={`O que pede atenção${painel.alertas.length ? ` · ${painel.alertas.length}` : ""}`}>
          {painel.alertas.length ? <ul className="max-h-[22rem] divide-y divide-border overflow-y-auto">
            {painel.alertas.map((alerta) => { const Icone = iconeDoAlerta[alerta.severidade]; return <li key={alerta.id}>
              <button type="button" onClick={() => abrirAlerta(alerta)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
                <Icone aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${corDoAlerta[alerta.severidade]}`} />
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-drap-950"><span className="sr-only">{rotuloDoAlerta[alerta.severidade]}: </span>{alerta.titulo}</span><span className="block text-xs text-muted-foreground">{alerta.detalhe}</span><span className="mt-0.5 block text-[0.7rem] text-drap-500">Origem: {alerta.origem}</span></span>
                <ArrowUpRight aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-drap-500" />
              </button>
            </li>; })}
          </ul> : <p className="px-4 py-8 text-sm text-muted-foreground">Nenhum desvio encontrado nos dados deste recorte: prazos, compras, propostas e cobranças dentro do esperado.</p>}
        </Bloco>

        <div className="grid content-start gap-4">
          {painel.projetos ? <Bloco titulo="Projetos e obras" acao="Abrir obras" onAbrir={() => onAbrir("works")}>
            <dl className="grid grid-cols-2 sm:grid-cols-4">
              <Numero rotulo="Em andamento" valor={String(painel.projetos.ativos)} detalhe={`${painel.projetos.obrasAtivas} obra(s)`} />
              <Numero rotulo="Atrasados" valor={String(painel.projetos.atrasados)} detalhe="passaram do prazo" atencao={painel.projetos.atrasados > 0} />
              <Numero rotulo="Avanço médio" valor={pct(painel.projetos.avancoMedio)} detalhe={`${painel.projetos.semPrazo} sem prazo definido`} />
              <Numero rotulo="Concluídos" valor={String(painel.projetos.concluidos)} detalhe={`${painel.projetos.emPausa} em pausa`} />
            </dl>
          </Bloco> : null}
          {painel.tarefas ? <Bloco titulo="Tarefas e produtividade" acao="Abrir tarefas" onAbrir={() => onAbrir("tasks")}>
            <dl className="grid grid-cols-2 sm:grid-cols-4">
              <Numero rotulo="Abertas" valor={String(painel.tarefas.abertas)} detalhe={`${painel.tarefas.semResponsavel} sem responsável`} />
              <Numero rotulo="Vencidas" valor={String(painel.tarefas.vencidas)} detalhe={`${painel.tarefas.bloqueadas} bloqueada(s)`} atencao={painel.tarefas.vencidas > 0} />
              <Numero rotulo="Vencem em 7 dias" valor={String(painel.tarefas.vencemEm7Dias)} />
              <Numero rotulo="Entregues no prazo" valor={pct(painel.tarefas.pontualidade)} detalhe={`${painel.tarefas.concluidasNoPeriodo} concluída(s) no período`} />
            </dl>
          </Bloco> : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-4">
        {painel.comercial ? <Bloco titulo="Comercial" acao="Abrir CRM" onAbrir={() => onAbrir("crm")}>
          <dl className="grid grid-cols-2">
            <Numero rotulo="Funil aberto" valor={reais(painel.comercial.valorAbertoCents)} detalhe={`${painel.comercial.abertas} oportunidade(s)`} />
            <Numero rotulo="Previsão ponderada" valor={reais(painel.comercial.valorPonderadoCents)} detalhe="valor × probabilidade" />
          </dl>
          <dl className="grid grid-cols-2 border-t border-border">
            <Numero rotulo="Conversão no período" valor={pct(painel.comercial.conversao)} detalhe={`${painel.comercial.ganhasNoPeriodo} ganha(s) · ${painel.comercial.perdidasNoPeriodo} perdida(s)`} />
            <Numero rotulo="Ganho no período" valor={reais(painel.comercial.valorGanhoCents)} detalhe={`${painel.comercial.contatosAtrasados} contato(s) atrasado(s) no funil`} />
          </dl>
          {painel.comercial.porEtapa.length ? <ul className="space-y-1.5 border-t border-border px-4 py-3 text-xs">{painel.comercial.porEtapa.map((etapa) => <li key={etapa.etapa} className="flex items-center gap-2"><span className="w-24 shrink-0 truncate text-muted-foreground">{ETAPAS[etapa.etapa] ?? etapa.etapa}</span><Progress className="h-1.5 flex-1" value={painel.comercial!.valorAbertoCents ? (etapa.valorCents / painel.comercial!.valorAbertoCents) * 100 : 0} aria-label={`${ETAPAS[etapa.etapa] ?? etapa.etapa}: ${reais(etapa.valorCents)}`} /><span className="w-24 shrink-0 text-right tabular-nums">{reais(etapa.valorCents)}</span></li>)}</ul> : null}
        </Bloco> : null}

        {painel.propostas ? <Bloco titulo="Propostas" acao="Abrir propostas" onAbrir={() => onAbrir("proposals")}>
          <dl className="grid grid-cols-2">
            <Numero rotulo="Enviadas no período" valor={String(painel.propostas.enviadasNoPeriodo)} detalhe={`aceite de ${pct(painel.propostas.aceite)}`} />
            <Numero rotulo="Aceitas no período" valor={reais(painel.propostas.valorAceitoCents)} detalhe={`${painel.propostas.aceitasNoPeriodo} proposta(s)`} />
          </dl>
          <dl className="grid grid-cols-1 border-t border-border">
            <Numero rotulo="Aguardando resposta do cliente" valor={reais(painel.propostas.valorAguardandoCents)} detalhe={`${painel.propostas.aguardandoResposta} proposta(s) enviada(s)`} />
          </dl>
        </Bloco> : null}

        {painel.custos ? <Bloco titulo="Custo: orçado × comprometido" acao="Abrir compras" onAbrir={() => onAbrir("purchases")}>
          {painel.custos.obrasComOrcamentoAprovado ? <>
            <dl className="grid grid-cols-2">
              <Numero rotulo="Custo direto orçado" valor={reais(painel.custos.custoPrevistoCents)} detalhe={`${painel.custos.obrasComOrcamentoAprovado} obra(s) com orçamento aprovado`} />
              <Numero rotulo="Comprometido em compras" valor={reais(painel.custos.comprometidoCents)} detalhe={`${pct(painel.custos.custoPrevistoCents ? Math.round(painel.custos.comprometidoCents / painel.custos.custoPrevistoCents * 100) : null)} do orçado`} atencao={painel.custos.comprometidoCents > painel.custos.custoPrevistoCents} />
            </dl>
            <dl className="grid grid-cols-2 border-t border-border">
              <Numero rotulo="Comprado no período" valor={reais(painel.custos.compradoNoPeriodoCents)} />
              <Numero rotulo="Pedidos a comprar" valor={String(painel.custos.pedidosAbertos)} detalhe={`${painel.custos.entregasAtrasadas} entrega(s) atrasada(s)`} atencao={painel.custos.entregasAtrasadas > 0} />
            </dl>
          </> : <p className="px-4 py-6 text-sm text-muted-foreground">Nenhuma obra tem orçamento aprovado. Aprove um orçamento para comparar o custo previsto com as compras. {painel.custos.pedidosAbertos} pedido(s) a comprar.</p>}
        </Bloco> : null}

        {painel.cobrancas ? <Bloco titulo="Cobranças emitidas" acao="Abrir financeiro" onAbrir={() => onAbrir("finance")}>
          <dl className="grid grid-cols-2">
            <Numero rotulo="A receber" valor={reais(painel.cobrancas.aReceberCents)} detalhe={`${painel.cobrancas.emAberto} em aberto`} />
            <Numero rotulo="Vencido" valor={reais(painel.cobrancas.vencidoCents)} detalhe={`${painel.cobrancas.vencidas} cobrança(s)`} atencao={painel.cobrancas.vencidas > 0} />
          </dl>
          <dl className="grid grid-cols-2 border-t border-border">
            <Numero rotulo="Recebido no período" valor={reais(painel.cobrancas.recebidoNoPeriodoCents)} />
            <Numero rotulo="Inadimplência" valor={pct(painel.cobrancas.inadimplencia)} detalhe="vencido ÷ emitido" />
          </dl>
          <p className="border-t border-border px-4 py-2 text-[0.7rem] text-muted-foreground">Só as cobranças emitidas por esta plataforma. Saldo e lançamentos ficam no Financeiro.</p>
        </Bloco> : null}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {painel.projetos?.ritmo.length ? <Bloco titulo="Avanço das obras contra o ritmo esperado" acao="Abrir cronograma" onAbrir={() => onAbrir("schedule")}>
          <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Obra ou projeto</TableHead><TableHead className="text-right">Esperado</TableHead><TableHead className="text-right">Executado</TableHead><TableHead className="text-right">Desvio</TableHead><TableHead className="text-right">Prazo</TableHead></TableRow></TableHeader>
            <TableBody>{painel.projetos.ritmo.map((linha) => <TableRow key={linha.id} className="cursor-pointer" onClick={() => onAbrir("projects", { projectId: linha.id })}>
              <TableCell className="min-w-40 whitespace-normal font-medium"><button type="button" className="text-left hover:underline" onClick={(evento) => { evento.stopPropagation(); onAbrir("projects", { projectId: linha.id }); }}>{linha.nome}</button></TableCell>
              <TableCell className="text-right tabular-nums">{linha.esperado}%</TableCell><TableCell className="text-right tabular-nums">{linha.executado}%</TableCell>
              <TableCell className={`text-right tabular-nums ${linha.desvio <= -15 ? "font-semibold text-destructive" : linha.desvio < 0 ? "text-amber-700" : "text-emerald-700"}`}>{linha.desvio > 0 ? "+" : ""}{linha.desvio} p.p.</TableCell>
              <TableCell className="text-right tabular-nums">{dataBr(linha.prazo)}</TableCell>
            </TableRow>)}</TableBody></Table></div>
          <p className="border-t border-border px-4 py-2 text-[0.7rem] text-muted-foreground">Esperado = tempo decorrido entre o início e o prazo, em ritmo constante. Obras sem as duas datas não entram.</p>
        </Bloco> : null}

        {painel.propostas || painel.custos ? <Bloco titulo="Contratado × comprado, por mês">
          {temSerie ? <div className="px-2 py-3"><ChartContainer config={grafico} className="aspect-auto h-64 w-full">
            <BarChart data={serie} accessibilityLayer><CartesianGrid vertical={false} /><XAxis dataKey="mes" tickLine={false} axisLine={false} tickMargin={8} /><YAxis tickLine={false} axisLine={false} width={64} tickFormatter={(valor: number) => valor >= 1000 ? `${Math.round(valor / 1000)} mil` : String(valor)} />
              <ChartTooltip content={<ChartTooltipContent formatter={(valor, nome) => <span className="flex w-full justify-between gap-4"><span className="text-muted-foreground">{grafico[nome as keyof typeof grafico]?.label ?? nome}</span><span className="font-medium tabular-nums">{reais(Number(valor) * 100)}</span></span>} />} />
              <ChartLegend content={<ChartLegendContent />} />
              {painel.propostas ? <Bar dataKey="contratado" fill="var(--color-contratado)" radius={2} /> : null}
              {painel.custos ? <Bar dataKey="comprado" fill="var(--color-comprado)" radius={2} /> : null}
            </BarChart></ChartContainer></div> : <p className="px-4 py-8 text-sm text-muted-foreground">Sem propostas aceitas nem pedidos comprados neste período.</p>}
        </Bloco> : null}
      </div>
      {estado === "carregando" ? <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />Atualizando…</p> : null}
    </> : null}
  </section>;
}
