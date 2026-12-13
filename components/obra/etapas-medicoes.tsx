"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Flag, History, LoaderCircle, Milestone, Pencil, Plus, Ruler, Trash2, TrendingUp, Undo2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { CurvaS, type MesDaCurva } from "@/components/obra/curva-s";
import { Carregando, Indisponivel, centavosDe, dataBr, pedir, percentual, reais } from "@/components/obra/comum";

type Situacao = "sem_datas" | "nao_iniciada" | "no_prazo" | "atrasada" | "adiantada" | "concluida";

type Etapa = {
  id: string; position: number; name: string; kind: "stage" | "milestone";
  plannedStart: string | null; plannedEnd: string | null; plannedCents: number | null; measuredCents: number | null;
  fromBudget: boolean; revision: number; executedPercent: number; remainingPercent: number;
  expectedPercent: number | null; deviationPercent: number | null; situation: Situacao; lastMeasuredOn: string | null;
};

type Previsao = { status: "sem_base"; reason: string } | { status: "concluida"; date: string } | { status: "prevista"; date: string; percentPerDay: number; measurements: number };

type Painel = {
  stages: Etapa[]; progressPercent: number; measurementCount: number;
  schedule: { hasValues: boolean; totalPlannedCents: number | null; unscheduledStages: number; unscheduledCents: number | null; months: MesDaCurva[] };
  forecast: Previsao; today: string; canEdit: boolean; canSeeValues: boolean; canEditValues: boolean;
  approvedBudget: { id: string; code: string; version: number } | null;
};

type Medicao = { id: string; stageId: string; stageName: string; measuredOn: string; percent: number; note: string; authorName: string; removable: boolean };

const rotuloSituacao: Record<Situacao, string> = {
  sem_datas: "Sem datas", nao_iniciada: "A iniciar", no_prazo: "No prazo", atrasada: "Atrasada", adiantada: "Adiantada", concluida: "Concluída",
};
const classeSituacao: Record<Situacao, string> = {
  sem_datas: "border-drap-200 bg-drap-50 text-drap-600",
  nao_iniciada: "border-drap-200 bg-drap-50 text-drap-600",
  no_prazo: "border-drap-200 bg-white text-drap-800",
  atrasada: "border-drap-danger/40 bg-drap-danger/10 text-drap-danger",
  adiantada: "border-drap-success/40 bg-drap-success/10 text-drap-success",
  concluida: "border-drap-success/40 bg-drap-success/10 text-drap-success",
};

const mensagem = (causa: unknown, padrao: string) => (causa instanceof Error ? causa.message : padrao);

/** Etapas e marcos da obra, medições, curva S e histórico. */
export function EtapasMedicoes({ projectId, onChanged }: { projectId: string; onChanged?: () => void }) {
  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  const [painel, setPainel] = useState<Painel | null>(null);
  const [medicoes, setMedicoes] = useState<Medicao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [formulario, setFormulario] = useState<{ etapa: Etapa | null } | null>(null);
  const [medindo, setMedindo] = useState<{ etapa: Etapa; chave: string } | null>(null);
  const [excluindo, setExcluindo] = useState<Etapa | null>(null);
  const [desfazendo, setDesfazendo] = useState<Medicao | null>(null);

  const carregar = useCallback(async (silencioso = false) => {
    if (!silencioso) setCarregando(true);
    setErro("");
    try {
      const [etapas, historico] = await Promise.all([
        pedir<Painel>(`${base}/etapas`),
        pedir<{ measurements: Medicao[] }>(`${base}/medicoes`),
      ]);
      setPainel(etapas); setMedicoes(historico.measurements ?? []);
    } catch (causa) {
      // Recarga depois de uma escrita que falha não apaga o que já está na tela.
      if (!silencioso) setPainel(null);
      setErro(mensagem(causa, "Não foi possível carregar as etapas."));
    } finally { setCarregando(false); }
  }, [base]);

  useEffect(() => {
    const timer = window.setTimeout(() => void carregar(), 0);
    return () => window.clearTimeout(timer);
  }, [carregar]);

  /** Escrita: só fecha o diálogo e avisa sucesso depois da resposta do servidor. */
  async function escrever(operacao: () => Promise<unknown>, sucesso: string, fechar: () => void) {
    if (ocupado) return;
    setOcupado(true);
    try {
      await operacao();
      fechar(); toast.success(sucesso);
      await carregar(true); onChanged?.();
    } catch (causa) {
      toast.error(mensagem(causa, "Não foi possível salvar. Nada foi alterado."));
    } finally { setOcupado(false); }
  }

  function salvarEtapa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formulario || !painel) return;
    const dados = new FormData(event.currentTarget);
    const kind = String(dados.get("kind")) === "milestone" ? "milestone" : "stage";
    const corpo: Record<string, unknown> = {
      name: String(dados.get("name") ?? "").trim(), kind,
      plannedStart: kind === "milestone" ? null : String(dados.get("plannedStart") ?? "") || null,
      plannedEnd: String(dados.get("plannedEnd") ?? "") || null,
    };
    if (painel.canEditValues && kind === "stage") {
      const centavos = centavosDe(String(dados.get("plannedValue") ?? ""));
      if (centavos === null) { toast.error("Valor previsto inválido. Use o formato 1.234,56."); return; }
      corpo.plannedCents = centavos;
    }
    const etapa = formulario.etapa;
    void escrever(
      () => etapa
        ? pedir(`${base}/etapas/${etapa.id}`, { method: "PATCH", body: JSON.stringify({ ...corpo, revision: etapa.revision }) })
        : pedir(`${base}/etapas`, { method: "POST", body: JSON.stringify(corpo) }),
      etapa ? "Etapa atualizada" : "Etapa criada", () => setFormulario(null),
    );
  }

  function salvarMedicao(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!medindo) return;
    const dados = new FormData(event.currentTarget);
    const percent = Number(String(dados.get("percent") ?? "").replace(",", "."));
    if (!(percent > 0)) { toast.error("Informe o percentual executado no período."); return; }
    // A chave nasce com o diálogo: reenviar depois de falha de rede não mede duas vezes.
    void escrever(
      () => pedir(`${base}/medicoes`, { method: "POST", body: JSON.stringify({
        stageId: medindo.etapa.id, measuredOn: String(dados.get("measuredOn") ?? ""), percent: Math.round(percent * 100) / 100,
        note: String(dados.get("note") ?? "").trim(), clientKey: medindo.chave,
      }) }),
      "Medição registrada", () => setMedindo(null),
    );
  }

  function mover(indice: number, passo: -1 | 1) {
    if (!painel) return;
    const ordem = painel.stages.map((etapa) => etapa.id);
    const destino = indice + passo;
    if (destino < 0 || destino >= ordem.length) return;
    [ordem[indice], ordem[destino]] = [ordem[destino], ordem[indice]];
    void escrever(() => pedir(`${base}/etapas`, { method: "PATCH", body: JSON.stringify({ order: ordem }) }), "Ordem atualizada", () => undefined);
  }

  if (carregando) return <Carregando texto="Carregando etapas e medições…" />;
  if (!painel) return <Indisponivel titulo="Etapas e medições indisponíveis" mensagem={erro || "Sem resposta do servidor."} onRetry={() => void carregar()} />;

  const { stages, schedule, forecast } = painel;
  const podeGerar = painel.canEdit && painel.approvedBudget && !stages.some((etapa) => etapa.fromBudget);
  const colunas = 5 + (painel.canSeeValues ? 1 : 0) + (painel.canEdit ? 1 : 0);

  return (
    <div className="space-y-6">
      {erro ? <Indisponivel titulo="Não foi possível atualizar a lista" mensagem={erro} onRetry={() => void carregar(true)} /> : null}

      <Card className="workspace-card border-border">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base"><Ruler className="size-5 text-drap-600" />Etapas e medições</CardTitle>
            <p className="mt-1 text-sm text-drap-500">Avanço físico da obra: <strong className="text-drap-900">{percentual(painel.progressPercent)}</strong> em {painel.measurementCount} medição(ões).{painel.canSeeValues ? " Etapas pesam pelo valor previsto." : ""}</p>
          </div>
          {painel.canEdit ? <div className="flex flex-wrap gap-2">
            {podeGerar ? <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => void escrever(() => pedir(`${base}/etapas`, { method: "POST", body: JSON.stringify({ fromBudgetId: painel.approvedBudget!.id }) }), "Etapas geradas do orçamento", () => undefined)}>Gerar do orçamento aprovado ({painel.approvedBudget!.code} v{painel.approvedBudget!.version})</Button> : null}
            <Button type="button" size="sm" onClick={() => setFormulario({ etapa: null })}><Plus />Nova etapa</Button>
          </div> : null}
        </CardHeader>
        <CardContent>
          {!stages.length ? <p className="rounded-md border border-dashed border-drap-200 bg-drap-50/70 p-5 text-sm text-drap-500">Nenhuma etapa cadastrada. {painel.canEdit ? (podeGerar ? "Gere as etapas do orçamento aprovado ou crie a primeira." : "Crie a primeira etapa para começar a medir.") : "Quem edita a obra cadastra as etapas."}</p>
            : <Table>
              <TableHeader><TableRow>
                <TableHead>Etapa</TableHead>
                {painel.canSeeValues ? <TableHead className="text-right">Previsto</TableHead> : null}
                <TableHead>Início</TableHead><TableHead>Fim</TableHead><TableHead className="min-w-[150px]">Executado</TableHead><TableHead>Desvio de prazo</TableHead>
                {painel.canEdit ? <TableHead className="text-right">Ações</TableHead> : null}
              </TableRow></TableHeader>
              <TableBody>{stages.map((etapa, indice) => <TableRow key={etapa.id}>
                <TableCell>
                  <span className="flex items-center gap-2 font-medium text-drap-900">{etapa.kind === "milestone" ? <Flag aria-hidden className="size-4 shrink-0 text-drap-500" /> : null}<span className="max-w-[32ch] truncate" title={etapa.name}>{etapa.name}</span></span>
                  <span className="block text-xs text-drap-500">{etapa.kind === "milestone" ? "Marco" : "Etapa"}{etapa.fromBudget ? " · do orçamento" : ""}{etapa.lastMeasuredOn ? ` · medida em ${dataBr(etapa.lastMeasuredOn)}` : ""}</span>
                </TableCell>
                {painel.canSeeValues ? <TableCell className="text-right tabular-nums">{etapa.kind === "milestone" ? "—" : <>{reais(etapa.plannedCents ?? 0)}{etapa.measuredCents ? <span className="block text-xs text-drap-500">{reais(etapa.measuredCents)} medidos</span> : null}</>}</TableCell> : null}
                <TableCell className="tabular-nums">{etapa.kind === "milestone" ? "—" : dataBr(etapa.plannedStart)}</TableCell>
                <TableCell className="tabular-nums">{dataBr(etapa.plannedEnd)}</TableCell>
                <TableCell><span className="mb-1 block text-sm tabular-nums">{percentual(etapa.executedPercent)}</span><Progress value={etapa.executedPercent} aria-label={`${etapa.name}: ${percentual(etapa.executedPercent)} executado`} className="h-1.5" /></TableCell>
                <TableCell>
                  <Badge variant="outline" className={classeSituacao[etapa.situation]}>{rotuloSituacao[etapa.situation]}</Badge>
                  {etapa.deviationPercent !== null && etapa.situation !== "concluida" ? <span className="mt-1 block text-xs tabular-nums text-drap-500">{etapa.deviationPercent > 0 ? "+" : ""}{etapa.deviationPercent.toLocaleString("pt-BR")} p.p. · esperado {percentual(etapa.expectedPercent ?? 0, 1)}</span> : null}
                </TableCell>
                {painel.canEdit ? <TableCell>
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    <Button type="button" size="sm" variant="outline" disabled={etapa.remainingPercent <= 0} onClick={() => setMedindo({ etapa, chave: crypto.randomUUID() })}>Medir</Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Editar ${etapa.name}`} onClick={() => setFormulario({ etapa })}><Pencil /></Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Subir ${etapa.name}`} disabled={ocupado || indice === 0} onClick={() => mover(indice, -1)}><ArrowUp /></Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Descer ${etapa.name}`} disabled={ocupado || indice === stages.length - 1} onClick={() => mover(indice, 1)}><ArrowDown /></Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Excluir ${etapa.name}`} onClick={() => setExcluindo(etapa)}><Trash2 /></Button>
                  </div>
                </TableCell> : null}
              </TableRow>)}
              {painel.canSeeValues && schedule.totalPlannedCents ? <TableRow><TableCell className="font-medium">Total previsto</TableCell><TableCell className="text-right font-medium tabular-nums">{reais(schedule.totalPlannedCents)}</TableCell><TableCell colSpan={colunas - 2} /></TableRow> : null}
              </TableBody>
            </Table>}
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="workspace-card border-border">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base"><TrendingUp className="size-5 text-drap-600" />Curva S: previsto × realizado</CardTitle>
            <p className="text-sm text-drap-500">{forecast.status === "prevista" ? `Término pelo ritmo medido: ${dataBr(forecast.date)} (${forecast.percentPerDay.toLocaleString("pt-BR")}% por dia, ${forecast.measurements} medições).` : forecast.status === "concluida" ? `Obra 100% medida em ${dataBr(forecast.date)}.` : `Previsão de término: ${forecast.reason.replace(/^Sem base: /, "sem base — ")}`}</p>
          </CardHeader>
          <CardContent>
            {schedule.months.length ? <CurvaS months={schedule.months} hasValues={schedule.hasValues} /> : <p className="rounded-md border border-dashed border-drap-200 bg-drap-50/70 p-5 text-sm text-drap-500">Informe início e fim previstos das etapas para ver a curva.</p>}
            {schedule.unscheduledStages ? <p className="mt-3 text-xs text-drap-500"><Milestone aria-hidden className="mr-1 inline size-3.5" />{schedule.unscheduledStages} etapa(s) sem início e fim previstos{schedule.unscheduledCents ? ` (${reais(schedule.unscheduledCents)})` : ""} ficam fora do previsto da curva.</p> : null}
          </CardContent>
        </Card>

        <Card className="workspace-card border-border">
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><History className="size-5 text-drap-600" />Histórico de medições</CardTitle><p className="text-sm text-drap-500">Só a última medição de cada etapa pode ser desfeita.</p></CardHeader>
          <CardContent>
            {!medicoes.length ? <p className="rounded-md border border-dashed border-drap-200 bg-drap-50/70 p-5 text-sm text-drap-500">Nenhuma medição registrada.</p>
              : <Table>
                <TableHeader><TableRow><TableHead>Data</TableHead><TableHead>Etapa</TableHead><TableHead className="text-right">No período</TableHead><TableHead>Por</TableHead>{painel.canEdit ? <TableHead className="text-right">Ação</TableHead> : null}</TableRow></TableHeader>
                <TableBody>{medicoes.map((medicao) => <TableRow key={medicao.id}>
                  <TableCell className="tabular-nums">{dataBr(medicao.measuredOn)}</TableCell>
                  <TableCell><span className="block max-w-[26ch] truncate" title={medicao.stageName}>{medicao.stageName}</span>{medicao.note ? <span className="block max-w-[32ch] whitespace-normal text-xs text-drap-500">{medicao.note}</span> : null}</TableCell>
                  <TableCell className="text-right tabular-nums">+{percentual(medicao.percent)}</TableCell>
                  <TableCell>{medicao.authorName}</TableCell>
                  {painel.canEdit ? <TableCell className="text-right">{medicao.removable ? <Button type="button" size="sm" variant="ghost" onClick={() => setDesfazendo(medicao)}><Undo2 />Desfazer</Button> : null}</TableCell> : null}
                </TableRow>)}</TableBody>
              </Table>}
          </CardContent>
        </Card>
      </div>

      <Dialog open={Boolean(formulario)} onOpenChange={(aberto) => { if (!aberto && !ocupado) setFormulario(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{formulario?.etapa ? "Editar etapa" : "Nova etapa"}</DialogTitle><DialogDescription>Marco é uma data de controle: não tem início nem valor e não pesa no avanço.</DialogDescription></DialogHeader>
          {formulario ? <form onSubmit={salvarEtapa} className="space-y-4" key={formulario.etapa?.id ?? "nova"}>
            <div className="space-y-1.5"><Label htmlFor="etapa-nome">Nome</Label><Input id="etapa-nome" name="name" required minLength={2} maxLength={160} defaultValue={formulario.etapa?.name ?? ""} /></div>
            <div className="space-y-1.5"><Label htmlFor="etapa-tipo">Tipo</Label><NativeSelect id="etapa-tipo" name="kind" defaultValue={formulario.etapa?.kind ?? "stage"} className="w-full"><NativeSelectOption value="stage">Etapa</NativeSelectOption><NativeSelectOption value="milestone">Marco</NativeSelectOption></NativeSelect></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="etapa-inicio">Início previsto</Label><Input id="etapa-inicio" name="plannedStart" type="date" defaultValue={formulario.etapa?.plannedStart ?? ""} /></div>
              <div className="space-y-1.5"><Label htmlFor="etapa-fim">Fim previsto (ou data do marco)</Label><Input id="etapa-fim" name="plannedEnd" type="date" defaultValue={formulario.etapa?.plannedEnd ?? ""} /></div>
            </div>
            {painel.canEditValues ? <div className="space-y-1.5"><Label htmlFor="etapa-valor">Valor previsto (R$)</Label><Input id="etapa-valor" name="plannedValue" inputMode="decimal" placeholder="0,00" defaultValue={formulario.etapa?.plannedCents ? (formulario.etapa.plannedCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : ""} /><p className="text-xs text-drap-500">É o peso da etapa no avanço da obra.</p></div>
              : <p className="text-xs text-drap-500">O valor previsto só é alterado por quem edita Orçamentos.</p>}
            <Button type="submit" className="w-full" disabled={ocupado}>{ocupado ? <LoaderCircle className="animate-spin" /> : null}Salvar etapa</Button>
          </form> : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(medindo)} onOpenChange={(aberto) => { if (!aberto && !ocupado) setMedindo(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Registrar medição</DialogTitle><DialogDescription>{medindo ? `${medindo.etapa.name}: ${percentual(medindo.etapa.executedPercent)} já medidos, restam ${percentual(medindo.etapa.remainingPercent)}.` : ""}</DialogDescription></DialogHeader>
          {medindo ? <form onSubmit={salvarMedicao} className="space-y-4" key={medindo.chave}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="medicao-data">Data da medição</Label><Input id="medicao-data" name="measuredOn" type="date" required max={painel.today} defaultValue={painel.today} /></div>
              <div className="space-y-1.5"><Label htmlFor="medicao-percentual">Executado no período (%)</Label><Input id="medicao-percentual" name="percent" type="number" required min={0.01} max={medindo.etapa.remainingPercent} step={0.01} inputMode="decimal" /></div>
            </div>
            <div className="space-y-1.5"><Label htmlFor="medicao-nota">Observação (opcional)</Label><Textarea id="medicao-nota" name="note" maxLength={500} rows={3} /></div>
            <Button type="submit" className="w-full" disabled={ocupado}>{ocupado ? <LoaderCircle className="animate-spin" /> : null}Registrar medição</Button>
          </form> : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(excluindo)} onOpenChange={(aberto) => { if (!aberto && !ocupado) setExcluindo(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Excluir etapa</DialogTitle><DialogDescription>{excluindo ? `"${excluindo.name}" sai da obra. Etapa com medição não pode ser excluída.` : ""}</DialogDescription></DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={ocupado} onClick={() => setExcluindo(null)}>Cancelar</Button>
            <Button type="button" variant="destructive" disabled={ocupado} onClick={() => excluindo && void escrever(() => pedir(`${base}/etapas/${excluindo.id}?revision=${excluindo.revision}`, { method: "DELETE" }), "Etapa excluída", () => setExcluindo(null))}>Excluir etapa</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(desfazendo)} onOpenChange={(aberto) => { if (!aberto && !ocupado) setDesfazendo(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Desfazer medição</DialogTitle><DialogDescription>{desfazendo ? `+${percentual(desfazendo.percent)} em "${desfazendo.stageName}", de ${dataBr(desfazendo.measuredOn)}. A exclusão fica registrada na auditoria.` : ""}</DialogDescription></DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={ocupado} onClick={() => setDesfazendo(null)}>Cancelar</Button>
            <Button type="button" variant="destructive" disabled={ocupado} onClick={() => desfazendo && void escrever(() => pedir(`${base}/medicoes/${desfazendo.id}`, { method: "DELETE" }), "Medição desfeita", () => setDesfazendo(null))}>Desfazer medição</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
