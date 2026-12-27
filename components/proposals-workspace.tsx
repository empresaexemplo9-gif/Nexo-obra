"use client";

import { conferirProposta, type Origem } from "@/lib/conferencia-proposta";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CalendarClock,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  Eye,
  ExternalLink,
  FileSignature,
  LoaderCircle,
  Mail,
  MessageCircle,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { ProposalDocument } from "@/components/proposal-document";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { lerValorBrasileiro } from "@/lib/drap-envelope";
import {
  MAX_PROPOSAL_ITEMS,
  defaultProposalMessage,
  emailUrl,
  formatDateTime,
  formatMoney,
  gerarParcelas,
  gmailUrl,
  itemTotalCents,
  newId,
  parcelasEmCentavos,
  parcelasProblem,
  proposalChannelLabels,
  proposalStatusLabels,
  proposalTotals,
  whatsappNumber,
  whatsappUrl,
  type ProposalChannel,
  type ProposalContent,
  type ProposalItem,
  type ProposalParcela,
  type ProposalSection,
  type ProposalStatus,
} from "@/lib/proposals";

type Project = { id: string; code: string; name: string };
type Client = { id: string; name: string };
type Budget = { id: string; code: string; version: number; projectName: string | null; status: string; totalCents: number; itemCount: number };

type Proposal = {
  id: string; code: string; title: string; status: ProposalStatus;
  projectId: string | null; projectName: string | null; clientId: string | null; clientName: string | null;
  recipientName: string; recipientEmail: string | null; recipientPhone: string | null;
  totalCents: number; validityDays: number;
  scheduledAt: number | null; scheduledChannel: "email" | "whatsapp" | null;
  issuedAt: number | null; sentAt: number | null; sentChannel: ProposalChannel | null;
  firstViewedAt: number | null; lastViewedAt: number | null; viewCount: number;
  acceptedAt: number | null; acceptedName: string | null; acceptedDocument: string | null;
  budgetVersionId?: string | null; budgetCode?: string | null; budgetVersion?: number | null; budgetStatus?: string | null;
  acceptance?: { budget: string; budgetPreviousStatus: string | null; project: string; projectPreviousCents: number | null; opportunities: number } | null;
  unseenNotice: boolean; createdByName: string; createdAt: number; updatedAt: number;
  link: string | null; content?: ProposalContent;
};

type Editable = {
  title: string; recipientName: string; recipientEmail: string; recipientPhone: string; validityDays: number; content: ProposalContent;
};

class RequestError extends Error {}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store", headers: { "Content-Type": "application/json", ...init?.headers } });
  const body = await response.json().catch(() => ({})) as T & { error?: string; details?: Record<string, string[] | undefined> };
  if (!response.ok) {
    const field = body.details && typeof body.details === "object" ? Object.values(body.details).flat().find(Boolean) : undefined;
    throw new RequestError(field ?? body.error ?? "Não foi possível concluir a operação.");
  }
  return body;
}

const statusTone: Record<ProposalStatus, string> = {
  draft: "border-drap-300 bg-drap-mist text-drap-950",
  scheduled: "border-drap-accent bg-drap-accent text-white",
  sent: "border-drap-warning bg-drap-warning text-drap-950",
  accepted: "border-drap-success bg-drap-success text-white",
  cancelled: "border-drap-danger bg-drap-danger text-white",
};

function StatusBadge({ proposal }: { proposal: Proposal }) {
  const label = proposal.status === "sent" && proposal.firstViewedAt ? "Aberta pelo cliente" : proposalStatusLabels[proposal.status];
  return <Badge variant="outline" className={statusTone[proposal.status]}>{label}</Badge>;
}

const toEditable = (proposal: Proposal): Editable => ({
  title: proposal.title,
  recipientName: proposal.recipientName,
  recipientEmail: proposal.recipientEmail ?? "",
  recipientPhone: proposal.recipientPhone ?? "",
  validityDays: proposal.validityDays,
  content: proposal.content!,
});

const sameEditable = (left: Editable | null, right: Editable | null) => JSON.stringify(left) === JSON.stringify(right);

/** Relógio que anda sozinho: "hora de enviar" vira verdade sem recarregar a tela. */
function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Horário sugerido para agendar: amanhã às 9h, no relógio do navegador. */
function suggestedSchedule() {
  const date = new Date(Date.now() + 86_400_000);
  date.setHours(9, 0, 0, 0);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Valor em reais digitado no padrão brasileiro. Só vira centavos ao sair do campo. */
function MoneyInput({ cents, onChange, disabled, label }: { cents: number; onChange: (cents: number) => void; disabled?: boolean; label: string }) {
  const [text, setText] = useState(() => (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }));
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
  return (
    <Input
      aria-label={label} inputMode="decimal" value={shown} disabled={disabled} className="text-right tabular-nums"
      onFocus={() => { setText((cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })); setFocused(true); }}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => { setFocused(false); const value = lerValorBrasileiro(text); onChange(value === null ? 0 : Math.max(0, Math.round(value * 100))); }}
    />
  );
}

function SectionsEditor({ label, sections, onChange, disabled }: { label: string; sections: ProposalSection[]; onChange: (sections: ProposalSection[]) => void; disabled: boolean }) {
  const update = (index: number, patch: Partial<ProposalSection>) => onChange(sections.map((section, position) => position === index ? { ...section, ...patch } : section));
  const move = (index: number, delta: number) => {
    const next = [...sections];
    const [section] = next.splice(index, 1);
    next.splice(index + delta, 0, section);
    onChange(next);
  };
  return (
    <div className="grid gap-3">
      {sections.map((section, index) => (
        <div key={section.id} className="grid gap-2 rounded-md border border-drap-200 bg-drap-50 p-3">
          <div className="flex items-center gap-2">
            <Input aria-label={`Título da seção ${index + 1} ${label}`} value={section.title} disabled={disabled} maxLength={120} placeholder="Título da seção" onChange={(event) => update(index, { title: event.target.value })} className="font-medium" />
            <Button type="button" variant="ghost" size="icon" disabled={disabled || index === 0} onClick={() => move(index, -1)} aria-label="Subir seção"><ArrowUp /></Button>
            <Button type="button" variant="ghost" size="icon" disabled={disabled || index === sections.length - 1} onClick={() => move(index, 1)} aria-label="Descer seção"><ArrowDown /></Button>
            <Button type="button" variant="ghost" size="icon" disabled={disabled} onClick={() => onChange(sections.filter((_, position) => position !== index))} aria-label={`Remover a seção ${section.title || index + 1}`}><Trash2 /></Button>
          </div>
          <Textarea aria-label={`Texto da seção ${section.title || index + 1}`} value={section.body} disabled={disabled} maxLength={8000} rows={4} placeholder="Escreva o texto desta seção. Deixe uma linha em branco para começar outro parágrafo." onChange={(event) => update(index, { body: event.target.value })} />
        </div>
      ))}
      {sections.length < 20 ? <Button type="button" variant="outline" size="sm" className="w-fit" disabled={disabled} onClick={() => onChange([...sections, { id: newId(), title: "", body: "" }])}><Plus />Adicionar seção {label}</Button> : null}
    </div>
  );
}

function ItemsEditor({ items, onChange, disabled }: { items: ProposalItem[]; onChange: (items: ProposalItem[]) => void; disabled: boolean }) {
  const [page,setPage]=useState(0);
  const start = Math.min(page, Math.max(0,Math.ceil(items.length/50)-1))*50;
  const update = (index: number, patch: Partial<ProposalItem>) => onChange(items.map((item, position) => position === index ? { ...item, ...patch } : item));
  return (
    <div className="grid gap-2">
      <div className="overflow-x-auto rounded-md border border-drap-200">
        <Table className="min-w-[52rem]">
          <TableHeader><TableRow><TableHead className="min-w-72">Descrição</TableHead><TableHead className="w-24">Unid.</TableHead><TableHead className="w-28 text-right">Qtd.</TableHead><TableHead className="w-36 text-right">Valor unit. (R$)</TableHead><TableHead className="w-32 text-right">Total</TableHead><TableHead className="w-12"><span className="sr-only">Remover</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {items.length ? items.slice(start,start+50).map((item, offset) => { const index=start+offset; return (
              <TableRow key={item.id}>
                <TableCell><Input aria-label={`Descrição do item ${index + 1}`} value={item.description} disabled={disabled} maxLength={500} onChange={(event) => update(index, { description: event.target.value })} /></TableCell>
                <TableCell><Input aria-label={`Unidade do item ${index + 1}`} value={item.unit} disabled={disabled} maxLength={20} onChange={(event) => update(index, { unit: event.target.value })} /></TableCell>
                <TableCell><Input aria-label={`Quantidade do item ${index + 1}`} type="number" min={0} step="any" value={Number.isFinite(item.quantity) ? item.quantity : 0} disabled={disabled} className="text-right tabular-nums" onChange={(event) => update(index, { quantity: Math.max(0, Number(event.target.value) || 0) })} /></TableCell>
                <TableCell><MoneyInput label={`Valor unitário do item ${index + 1}`} cents={item.unitPriceCents} disabled={disabled} onChange={(cents) => update(index, { unitPriceCents: cents })} /></TableCell>
                <TableCell className="text-right font-medium tabular-nums">{formatMoney(itemTotalCents(item))}</TableCell>
                <TableCell><Button type="button" variant="ghost" size="icon" disabled={disabled} onClick={() => onChange(items.filter((_, position) => position !== index))} aria-label={`Remover o item ${index + 1}`}><Trash2 /></Button></TableCell>
              </TableRow>
            );}) : <TableRow><TableCell colSpan={6} className="py-6 text-center text-sm text-drap-500">Nenhum item. Inclua ao menos um para poder enviar.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
      {items.length>50 && <div className="flex items-center gap-3 text-sm"><Button type="button" variant="outline" size="sm" disabled={!start} onClick={()=>setPage(start/50-1)}>Anterior</Button>{start+1}–{Math.min(start+50,items.length)} de {items.length}<Button type="button" variant="outline" size="sm" disabled={start+50>=items.length} onClick={()=>setPage(start/50+1)}>Próxima</Button></div>}
      {items.length < MAX_PROPOSAL_ITEMS ? <Button type="button" variant="outline" size="sm" className="w-fit" disabled={disabled} onClick={() => {setPage(Math.floor(items.length/50)); onChange([...items, { id: newId(), description: "Novo item", unit: "un", quantity: 1, unitPriceCents: 0 }]);}}><Plus />Adicionar item</Button> : null}
    </div>
  );
}

const budgetStatusLabels: Record<string, string> = { draft: "em rascunho", sent: "enviado", approved: "aprovado", rejected: "rejeitado", archived: "arquivado" };

/** O que o aceite do cliente fez, sozinho, no orçamento e no projeto de origem. */
function acceptanceNotes(proposal: Proposal): string[] {
  const effects = proposal.acceptance;
  if (!effects) return [];
  const budget = proposal.budgetCode ? `Orçamento ${proposal.budgetCode}${proposal.budgetVersion ? ` v${proposal.budgetVersion}` : ""}` : "Orçamento de origem";
  const notes: string[] = [];
  if (effects.budget === "aprovado") notes.push(`${budget} aprovado pelo aceite.`);
  else if (effects.budget === "nao_propagado") {
    notes.push(effects.budgetPreviousStatus === "approved"
      ? `${budget} já estava aprovado.`
      : `${budget} não foi aprovado pelo aceite: estava ${budgetStatusLabels[effects.budgetPreviousStatus ?? ""] ?? effects.budgetPreviousStatus ?? "em outra situação"}. Atualize a situação dele em Orçamentos.`);
  } else if (effects.budget === "nao_encontrado") notes.push("O orçamento de origem não existe mais; nada foi aprovado.");
  if (effects.project === "valor_gravado") notes.push(`Valor aceito gravado no projeto${proposal.projectName ? ` ${proposal.projectName}` : ""}.`);
  else if (effects.project === "valor_mantido" && effects.projectPreviousCents) notes.push(`O projeto já tinha valor definido (${formatMoney(effects.projectPreviousCents)}) e ele foi mantido.`);
  if (effects.opportunities > 0) notes.push("O aceite foi anotado no histórico da oportunidade no CRM.");
  return notes;
}

const percentText = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 4 });

/** Cronograma de pagamento: gera "entrada + N parcelas" e deixa ajustar cada linha. */
function ParcelasEditor({ parcelas, totalCents, onChange, disabled }: {
  parcelas: ProposalParcela[] | undefined; totalCents: number; onChange: (parcelas: ProposalParcela[] | undefined) => void; disabled: boolean;
}) {
  const [entrada, setEntrada] = useState("30");
  const [quantidade, setQuantidade] = useState("3");
  const [intervalo, setIntervalo] = useState("30");
  const list = parcelas ?? [];
  const emValor = list.length > 0 && list.every((parcela) => parcela.valorCents !== undefined);
  const problem = parcelasProblem(parcelas, totalCents);
  const calculadas = parcelasEmCentavos(parcelas, totalCents);
  const update = (index: number, patch: Partial<ProposalParcela>) => onChange(list.map((parcela, position) => position === index ? { ...parcela, ...patch } : parcela));

  function generate() {
    const percentual = lerValorBrasileiro(entrada || "0");
    if (percentual === null || percentual < 0 || percentual > 100) { toast.error("Informe a entrada entre 0 e 100%."); return; }
    const next = gerarParcelas({ entradaPercentual: percentual, quantidade: Number(quantidade) || 0, intervaloDias: Number(intervalo) || 30 });
    if (!next.length) { toast.error("Informe uma entrada ou ao menos uma parcela."); return; }
    onChange(next);
  }

  // Trocar a unidade converte o que já está na tela, sem perder as linhas.
  function switchUnit(unit: string) {
    if (!list.length || (unit === "valor") === emValor) return;
    if (unit === "valor") {
      if (!calculadas.length) { toast.error("Feche a soma em 100% antes de passar para valores."); return; }
      onChange(list.map((parcela, index) => ({ id: parcela.id, descricao: parcela.descricao, valorCents: Math.max(1, calculadas[index].valorCents), ...(parcela.data ? { data: parcela.data } : { vencimentoDias: parcela.vencimentoDias ?? 0 }) })));
      return;
    }
    let restante = 1_000_000;
    onChange(list.map((parcela, index) => {
      const unidades = index === list.length - 1 ? restante : Math.min(restante, totalCents > 0 ? Math.round((parcela.valorCents ?? 0) * 1_000_000 / totalCents) : 0);
      restante -= unidades;
      return { id: parcela.id, descricao: parcela.descricao, percentual: Math.max(1, unidades) / 10_000, ...(parcela.data ? { data: parcela.data } : { vencimentoDias: parcela.vencimentoDias ?? 0 }) };
    }));
  }

  return (
    <div className="grid gap-3">
      <div>
        <h3 className="text-sm font-semibold">Cronograma de pagamento</h3>
        <p className="mt-1 text-sm text-drap-500">Opcional. As parcelas aparecem na proposta do cliente e ficam guardadas no aceite.</p>
      </div>
      {!disabled ? (
        <div className="flex flex-wrap items-end gap-3">
          <div><label htmlFor="par-entrada" className="mb-1.5 block text-sm font-medium">Entrada (%)</label><Input id="par-entrada" inputMode="decimal" value={entrada} onChange={(event) => setEntrada(event.target.value)} className="w-24 text-right tabular-nums" /></div>
          <div><label htmlFor="par-quantidade" className="mb-1.5 block text-sm font-medium">Parcelas</label><Input id="par-quantidade" type="number" min={0} max={59} value={quantidade} onChange={(event) => setQuantidade(event.target.value)} className="w-24 text-right tabular-nums" /></div>
          <div><label htmlFor="par-intervalo" className="mb-1.5 block text-sm font-medium">A cada (dias)</label><Input id="par-intervalo" type="number" min={1} max={365} value={intervalo} onChange={(event) => setIntervalo(event.target.value)} className="w-28 text-right tabular-nums" /></div>
          <Button type="button" variant="outline" onClick={generate}>{list.length ? "Gerar de novo" : "Gerar parcelas"}</Button>
          {list.length ? <div><label htmlFor="par-unidade" className="mb-1.5 block text-sm font-medium">Parcelas em</label><NativeSelect id="par-unidade" value={emValor ? "valor" : "percentual"} onChange={(event) => switchUnit(event.target.value)}><option value="percentual">Percentual</option><option value="valor">Valor (R$)</option></NativeSelect></div> : null}
        </div>
      ) : null}
      {list.length ? (
        <>
          <div className="overflow-x-auto rounded-md border border-drap-200">
            <Table className="min-w-[46rem]">
              <TableHeader><TableRow><TableHead className="min-w-56">Parcela</TableHead><TableHead className="w-32 text-right">{emValor ? "Valor (R$)" : "Percentual (%)"}</TableHead><TableHead className="w-72">Vencimento</TableHead><TableHead className="w-32 text-right">Valor</TableHead><TableHead className="w-12"><span className="sr-only">Remover</span></TableHead></TableRow></TableHeader>
              <TableBody>
                {list.map((parcela, index) => (
                  <TableRow key={parcela.id}>
                    <TableCell><Input aria-label={`Descrição da parcela ${index + 1}`} value={parcela.descricao} disabled={disabled} maxLength={120} onChange={(event) => update(index, { descricao: event.target.value })} /></TableCell>
                    <TableCell>{parcela.valorCents !== undefined
                      ? <MoneyInput label={`Valor da parcela ${index + 1}`} cents={parcela.valorCents} disabled={disabled} onChange={(cents) => update(index, { valorCents: cents })} />
                      : <Input aria-label={`Percentual da parcela ${index + 1}`} type="number" min={0} max={100} step="any" value={parcela.percentual ?? 0} disabled={disabled} className="text-right tabular-nums" onChange={(event) => update(index, { percentual: Math.max(0, Math.min(100, Number(event.target.value) || 0)) })} />}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <NativeSelect aria-label={`Tipo de vencimento da parcela ${index + 1}`} value={parcela.data !== undefined ? "data" : "dias"} disabled={disabled} onChange={(event) => onChange(list.map((current, position) => {
                          if (position !== index) return current;
                          const { vencimentoDias, data, ...rest } = current;
                          return event.target.value === "data" ? { ...rest, data: data ?? new Date(Date.now() + (vencimentoDias ?? 0) * 86_400_000).toISOString().slice(0, 10) } : { ...rest, vencimentoDias: vencimentoDias ?? 0 };
                        }))}><option value="dias">Dias após o aceite</option><option value="data">Data fixa</option></NativeSelect>
                        {parcela.data !== undefined
                          ? <Input aria-label={`Data de vencimento da parcela ${index + 1}`} type="date" value={parcela.data} disabled={disabled} onChange={(event) => update(index, { data: event.target.value })} className="w-40" />
                          : <Input aria-label={`Dias até o vencimento da parcela ${index + 1}`} type="number" min={0} max={3650} value={parcela.vencimentoDias ?? 0} disabled={disabled} className="w-24 text-right tabular-nums" onChange={(event) => update(index, { vencimentoDias: Math.max(0, Math.min(3650, Math.floor(Number(event.target.value) || 0))) })} />}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{calculadas[index] ? formatMoney(calculadas[index].valorCents) : "—"}</TableCell>
                    <TableCell><Button type="button" variant="ghost" size="icon" disabled={disabled} onClick={() => onChange(list.length === 1 ? undefined : list.filter((_, position) => position !== index))} aria-label={`Remover a parcela ${index + 1}`}><Trash2 /></Button></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {problem ? <p role="alert" className="text-sm text-drap-danger">{problem}</p>
            : <p className="text-sm text-drap-500">{emValor ? "As parcelas somam" : `${percentText(100)}% em ${list.length} ${list.length === 1 ? "parcela" : "parcelas"}:`} {formatMoney(totalCents)}, o total da proposta.</p>}
          {!disabled ? (
            <div className="flex flex-wrap gap-2">
              {list.length < 60 ? <Button type="button" variant="outline" size="sm" onClick={() => onChange([...list, emValor ? { id: newId(), descricao: `Parcela ${list.length + 1}`, valorCents: 1, vencimentoDias: 0 } : { id: newId(), descricao: `Parcela ${list.length + 1}`, percentual: 1, vencimentoDias: 0 }])}><Plus />Adicionar parcela</Button> : null}
              <Button type="button" variant="ghost" size="sm" onClick={() => onChange(undefined)}><X />Remover cronograma</Button>
            </div>
          ) : null}
        </>
      ) : disabled ? <p className="text-sm text-drap-500">Esta proposta não tem cronograma de pagamento.</p> : null}
    </div>
  );
}

function CreateDialog({ open, onOpenChange, projects, clients, onCreated }: {
  open: boolean; onOpenChange: (open: boolean) => void; projects: Project[]; clients: Client[]; onCreated: (proposal: Proposal) => void;
}) {
  const [budgets, setBudgets] = useState<Budget[] | null>(null);
  const [budgetsError, setBudgetsError] = useState("");
  const [title, setTitle] = useState("");
  const [budgetId, setBudgetId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [clientId, setClientId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || budgets) return;
    requestJson<{ budgets: Budget[] }>("/api/budgets")
      .then((body) => setBudgets(body.budgets.filter((budget) => budget.status !== "archived")))
      .catch((cause) => setBudgetsError(cause instanceof Error ? cause.message : "Não foi possível carregar os orçamentos."));
  }, [open, budgets]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true); setError("");
    try {
      const body = await requestJson<{ proposal: Proposal }>("/api/proposals", { method: "POST", body: JSON.stringify({
        title, budgetVersionId: budgetId || null, projectId: budgetId ? null : projectId || null, clientId: clientId || null,
      }) });
      setTitle(""); setBudgetId(""); setProjectId(""); setClientId("");
      onCreated(body.proposal);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível criar a proposta.");
    } finally { setSaving(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Nova proposta</DialogTitle><DialogDescription>Comece de um orçamento para trazer os itens e valores, ou em branco. Tudo pode ser editado depois.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div><label htmlFor="proposta-titulo" className="mb-1.5 block text-sm font-medium">Título</label><Input id="proposta-titulo" value={title} onChange={(event) => setTitle(event.target.value)} required minLength={2} maxLength={160} placeholder="Ex.: Projeto de interiores — Apartamento 302" /></div>
          <div>
            <label htmlFor="proposta-orcamento" className="mb-1.5 block text-sm font-medium">Orçamento de origem</label>
            <NativeSelect id="proposta-orcamento" value={budgetId} onChange={(event) => setBudgetId(event.target.value)} className="w-full" disabled={!budgets}>
              <option value="">Em branco</option>
              {(budgets ?? []).map((budget) => <option key={budget.id} value={budget.id}>{budget.code} v{budget.version}{budget.projectName ? ` · ${budget.projectName}` : ""} · {formatMoney(budget.totalCents)}</option>)}
            </NativeSelect>
            {budgetsError ? <p className="mt-1 text-xs text-drap-danger">{budgetsError}</p> : !budgets ? <p className="mt-1 text-xs text-drap-500">Carregando orçamentos…</p> : null}
          </div>
          {!budgetId ? (
            <div>
              <label htmlFor="proposta-projeto" className="mb-1.5 block text-sm font-medium">Projeto <span className="font-normal text-drap-500">(opcional)</span></label>
              <NativeSelect id="proposta-projeto" value={projectId} onChange={(event) => setProjectId(event.target.value)} className="w-full">
                <option value="">Sem projeto</option>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}
              </NativeSelect>
            </div>
          ) : null}
          <div>
            <label htmlFor="proposta-cliente" className="mb-1.5 block text-sm font-medium">Cliente <span className="font-normal text-drap-500">(se vazio, vem do projeto)</span></label>
            <NativeSelect id="proposta-cliente" value={clientId} onChange={(event) => setClientId(event.target.value)} className="w-full">
              <option value="">Do projeto</option>
              {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
            </NativeSelect>
          </div>
          {error ? <p role="alert" className="text-sm text-drap-danger">{error}</p> : null}
          <Button type="submit" disabled={saving || title.trim().length < 2}>{saving ? <LoaderCircle className="animate-spin" /> : <Plus />}Criar proposta</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Timeline({ proposal }: { proposal: Proposal }) {
  const rows: Array<[string, string, boolean]> = [
    ["Criada", `${formatDateTime(proposal.createdAt)} · ${proposal.createdByName}`, true],
    ["Emitida", proposal.issuedAt ? formatDateTime(proposal.issuedAt) : "No primeiro envio", Boolean(proposal.issuedAt)],
    ["Enviada", proposal.sentAt ? `${formatDateTime(proposal.sentAt)} · ${proposal.sentChannel ? proposalChannelLabels[proposal.sentChannel] : ""}` : proposal.scheduledAt ? `Agendada para ${formatDateTime(proposal.scheduledAt)}` : "Ainda não", Boolean(proposal.sentAt)],
    ["Aberta pelo cliente", proposal.firstViewedAt ? `${formatDateTime(proposal.firstViewedAt)}${proposal.viewCount > 1 ? ` · ${proposal.viewCount} aberturas, última ${formatDateTime(proposal.lastViewedAt ?? proposal.firstViewedAt)}` : ""}` : "Ainda não", Boolean(proposal.firstViewedAt)],
    ["Aceita", proposal.acceptedAt ? `${formatDateTime(proposal.acceptedAt)} · ${proposal.acceptedName}${proposal.acceptedDocument ? ` · ${proposal.acceptedDocument}` : ""}` : "Ainda não", Boolean(proposal.acceptedAt)],
  ];
  return (
    <ol className="grid gap-3">
      {rows.map(([label, detail, done]) => (
        <li key={label} className="flex gap-3 text-sm">
          <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border ${done ? "border-drap-success bg-drap-success text-white" : "border-drap-300 text-transparent"}`}><Check className="size-3" /></span>
          <span><span className="block font-medium">{label}</span><span className="text-drap-500">{detail}</span></span>
        </li>
      ))}
    </ol>
  );
}

function Editor({ proposalId, organizationName, timezone, canEdit, onBack, onChanged }: {
  proposalId: string; organizationName: string; timezone: string; canEdit: boolean; onBack: () => void; onChanged: (proposal: Proposal) => void;
}) {
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [draft, setDraft] = useState<Editable | null>(null);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [scheduleAt, setScheduleAt] = useState(suggestedSchedule);
  const [scheduleChannel, setScheduleChannel] = useState<"whatsapp" | "email">("whatsapp");
  const [messageTouched, setMessageTouched] = useState(false);
  const now = useNow();

  const apply = useCallback((next: Proposal) => {
    setProposal(next); setDraft(toEditable(next)); onChanged(next);
  }, [onChanged]);

  useEffect(() => {
    let cancelled = false;
    requestJson<{ proposal: Proposal }>(`/api/proposals/${proposalId}`)
      .then((body) => { if (!cancelled) apply(body.proposal); })
      .catch((cause) => { if (!cancelled) setLoadError(cause instanceof Error ? cause.message : "Não foi possível abrir a proposta."); });
    return () => { cancelled = true; };
  }, [proposalId, apply]);

  const [source,setSource] = useState<{id:string;items?:Origem[];error?:boolean}>();
  const [revisions,setRevisions]=useState<{id:string;author_name:string;saved_at:number}[]>([]);
  const [snapshot,setSnapshot]=useState<Required<Pick<Proposal,"title"|"recipientName"|"content"|"issuedAt"|"validityDays">>>();
  const budgetId=proposal?.budgetVersionId;
  const loadSource=(id:string)=>requestJson<{items:Origem[]}>(`/api/budgets/${encodeURIComponent(id)}/items`);
  useEffect(()=>{
    if(!budgetId)return;
    let live=true;
    loadSource(budgetId).then(({items})=>{if(live)setSource({id:budgetId,items});}).catch(()=>{if(live)setSource({id:budgetId,error:true});});
    return ()=>{live=false;};
  },[budgetId]);
  const comparison = useMemo(()=>budgetId && source?.id===budgetId && source.items && draft ? conferirProposta(source.items,draft.content):null,[budgetId,source,draft]);
  async function review() {
    if(!budgetId || !draft)return {reviewed:false};
    const {items}=await loadSource(budgetId);
    setSource({id:budgetId,items});
    const check=conferirProposta(items,draft.content);
    if(!check.changes.length && !check.discountCents)return {reviewed:false};
    return window.confirm(`Há ${check.changes.length} linha(s) divergente(s) e ${formatMoney(check.discountCents)} de desconto. Diferença total de ${formatMoney(check.delta)} frente ao orçamento. Conferiu os valores e deseja prosseguir?`)?{reviewed:true}:null;
  }
  const saved = useMemo(() => proposal ? toEditable(proposal) : null, [proposal]);
  const dirty = Boolean(draft && saved && !sameEditable(draft, saved));
  const locked = !canEdit || proposal?.status === "accepted" || proposal?.status === "cancelled";
  const defaultMessage = useMemo(() => proposal && draft ? defaultProposalMessage({ recipientName: draft.recipientName, organizationName, code: proposal.code, title: draft.title }) : "", [proposal, draft, organizationName]);
  const shownMessage = messageTouched ? message : defaultMessage;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (loadError) return <Card><CardContent className="flex items-center gap-3 py-8 text-sm"><CircleAlert className="text-drap-danger" />{loadError}<Button variant="outline" size="sm" onClick={onBack}>Voltar</Button></CardContent></Card>;
  if (!proposal || !draft) return <div className="grid min-h-64 place-items-center"><LoaderCircle className="animate-spin text-drap-600" aria-label="Carregando proposta" /></div>;

  const setContent = (patch: Partial<ProposalContent>) => setDraft({ ...draft, content: { ...draft.content, ...patch } });
  const totals = proposalTotals(draft.content);

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const body = await requestJson<{ proposal: Proposal }>(`/api/proposals/${proposalId}`, { method: "PATCH", body: JSON.stringify({
        title: draft.title, recipientName: draft.recipientName, recipientEmail: draft.recipientEmail || null,
        recipientPhone: draft.recipientPhone || null, validityDays: draft.validityDays, content: draft.content,
      }) });
      apply(body.proposal);
      setRevisions([]);setSnapshot(undefined);
      toast.success("Proposta salva");
    } catch (cause) {
      // Erro de rede não descarta nada: o rascunho continua na tela para tentar de novo.
      toast.error(cause instanceof Error ? cause.message : "Não foi possível salvar. Suas alterações continuam na tela.");
    } finally { setSaving(false); }
  }

  async function send(channel: ProposalChannel, via?: "gmail") {
    if (!proposal || !draft) return;
    if (dirty) { toast.error("Salve as alterações antes de enviar."); return; }
    // A janela abre antes da chamada: navegador bloqueia janela aberta depois de esperar a rede.
    const popup = channel === "whatsapp" || via === "gmail" ? window.open("", "_blank") : null;
    setBusy(`send-${channel}`);
    try {
      const confirmation=await review();if(!confirmation){popup?.close();return;}
      const body = await requestJson<{ proposal: Proposal }>(`/api/proposals/${proposalId}/send`, { method: "POST", body: JSON.stringify({ channel,...confirmation,updatedAt:proposal.updatedAt }) });
      apply(body.proposal);
      const link = body.proposal.link!;
      const subject = `Proposta ${body.proposal.code} — ${body.proposal.title}`;
      if (channel === "whatsapp") {
        const url = whatsappUrl(draft.recipientPhone, shownMessage, link);
        if (popup) popup.location.href = url; else window.location.href = url;
        toast.success("WhatsApp aberto com a proposta. Confira e toque em enviar.");
      } else if (channel === "email") {
        const url = via === "gmail" ? gmailUrl(draft.recipientEmail, subject, shownMessage, link) : emailUrl(draft.recipientEmail, subject, shownMessage, link);
        if (popup) popup.location.href = url; else window.location.href = url;
        toast.success("E-mail aberto com a proposta. Confira e envie.");
      } else {
        try { await navigator.clipboard.writeText(link); toast.success("Link copiado. A proposta está no ar."); }
        catch { toast.message("Copie o link no campo abaixo.", { description: link }); }
      }
    } catch (cause) {
      popup?.close();
      toast.error(cause instanceof Error ? cause.message : "Não foi possível enviar.");
    } finally { setBusy(null); }
  }

  async function schedule(event: FormEvent) {
    event.preventDefault();
    if (dirty) { toast.error("Salve as alterações antes de agendar."); return; }
    setBusy("schedule");
    try {
      const confirmation=await review();if(!confirmation)return;
      const at = new Date(scheduleAt);
      if (Number.isNaN(at.getTime())) throw new Error("Informe data e hora válidas.");
      const body = await requestJson<{ proposal: Proposal }>(`/api/proposals/${proposalId}/schedule`, { method: "POST", body: JSON.stringify({ channel: scheduleChannel, at: at.toISOString(),...confirmation,updatedAt:proposal?.updatedAt }) });
      apply(body.proposal);
      toast.success(`Envio agendado para ${formatDateTime(at.getTime())}`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Não foi possível agendar.");
    } finally { setBusy(null); }
  }

  async function unschedule() {
    setBusy("unschedule");
    try { apply((await requestJson<{ proposal: Proposal }>(`/api/proposals/${proposalId}/schedule`, { method: "DELETE" })).proposal); toast.success("Agendamento cancelado"); }
    catch (cause) { toast.error(cause instanceof Error ? cause.message : "Não foi possível cancelar o agendamento."); }
    finally { setBusy(null); }
  }

  async function cancelProposal() {
    if (!window.confirm(`Cancelar a proposta ${proposal?.code}? O link deixa de abrir para o cliente.`)) return;
    setBusy("cancel");
    try { apply((await requestJson<{ proposal: Proposal }>(`/api/proposals/${proposalId}`, { method: "DELETE" })).proposal); toast.success("Proposta cancelada"); }
    catch (cause) { toast.error(cause instanceof Error ? cause.message : "Não foi possível cancelar."); }
    finally { setBusy(null); }
  }

  const scheduledDue = proposal.status === "scheduled" && proposal.scheduledAt !== null && proposal.scheduledAt <= now;
  const canSend = canEdit && ["draft", "scheduled", "sent"].includes(proposal.status);
  const phoneOk = Boolean(whatsappNumber(draft.recipientPhone));

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => { if (!dirty || window.confirm("Sair sem salvar as alterações?")) onBack(); }}><ArrowLeft />Propostas</Button>
        <div className="min-w-0 flex-1"><p className="text-xs uppercase tracking-[0.16em] text-drap-band">{proposal.code}</p><h2 className="truncate text-xl font-medium">{draft.title || "Sem título"}</h2></div>
        <StatusBadge proposal={proposal} />
        {canEdit && !locked ? <Button onClick={() => void save()} disabled={!dirty || saving}>{saving ? <LoaderCircle className="animate-spin" /> : <Save />}{dirty ? "Salvar alterações" : "Salvo"}</Button> : null}
      </div>

      {proposal.status === "accepted" ? <div role="status" className="flex items-start gap-3 rounded-md border border-drap-success bg-drap-success px-4 py-3 text-sm text-white"><CheckCircle2 className="mt-0.5 size-5 shrink-0" /><p>Aceita por <strong>{proposal.acceptedName}</strong> em {formatDateTime(proposal.acceptedAt!)}. A proposta está travada; o aceite guarda a versão exata que o cliente leu.</p></div> : null}
      {proposal.status === "accepted" && acceptanceNotes(proposal).length ? <ul role="status" aria-label="O que o aceite atualizou" className="grid gap-1 rounded-md border border-drap-200 bg-card px-4 py-3 text-sm text-drap-950">{acceptanceNotes(proposal).map((note) => <li key={note}>{note}</li>)}</ul> : null}
      {proposal.sentAt && <details className="rounded-md border bg-white p-3 text-sm" onToggle={e=>{
        if(e.currentTarget.open)void requestJson<{revisions:typeof revisions}>(`/api/proposals/${proposalId}/revisions`)
          .then(r=>setRevisions(r.revisions)).catch(()=>toast.error("Falha ao buscar o histórico."));
      }}>
        <summary className="cursor-pointer">Histórico das versões anteriores à edição do link público</summary>
        {!revisions.length && <p>Sem revisões arquivadas.</p>}
        {revisions.map(r=><Button key={r.id} variant="outline" size="sm" onClick={async()=>{
          try{const v=await requestJson<{snapshot:typeof snapshot}>(`/api/proposals/${proposalId}/revisions?id=${r.id}`); setSnapshot(v.snapshot);}
          catch{toast.error("Não foi possível abrir a versão.");}
        }}>Antes de {formatDateTime(r.saved_at)} · {r.author_name}</Button>)}
        {snapshot && <ProposalDocument data={{...snapshot,code:proposal.code,organizationName,timezone,projectName:proposal.projectName}}/>}
      </details>}
      {proposal.status === "sent" && canEdit ? <p className="rounded-md border border-drap-warning bg-drap-warning px-4 py-2 text-sm text-drap-950">Já enviada: o que você salvar aparece para o cliente no mesmo link, com o aviso de que a proposta foi atualizada.</p> : null}
      {scheduledDue ? <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border border-drap-accent bg-drap-accent px-4 py-3 text-sm text-white"><CalendarClock className="size-5" /><p className="flex-1">Hora de enviar: agendada para {formatDateTime(proposal.scheduledAt!)} por {proposal.scheduledChannel === "whatsapp" ? "WhatsApp" : "e-mail"}.</p><Button size="sm" variant="secondary" onClick={() => void send(proposal.scheduledChannel ?? "whatsapp")} disabled={Boolean(busy)}>Enviar agora</Button></div> : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Tabs defaultValue="edit" className="min-w-0">
          <TabsList><TabsTrigger value="edit">Editar</TabsTrigger><TabsTrigger value="preview"><Eye />Ver como o cliente</TabsTrigger></TabsList>
          <TabsContent value="edit" className="mt-4">
            <Card>
              <CardContent className="grid gap-6 pt-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><label htmlFor="ed-titulo" className="mb-1.5 block text-sm font-medium">Título da proposta</label><Input id="ed-titulo" value={draft.title} disabled={locked} maxLength={160} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></div>
                  <div><label htmlFor="ed-cabecalho" className="mb-1.5 block text-sm font-medium">Cabeçalho do documento</label><Input id="ed-cabecalho" value={draft.content.heading} disabled={locked} maxLength={160} onChange={(event) => setContent({ heading: event.target.value })} /></div>
                </div>
                <div className="grid gap-2"><h3 className="text-sm font-semibold">Antes dos valores</h3><SectionsEditor label="antes dos valores" sections={draft.content.sectionsBefore} disabled={locked} onChange={(sectionsBefore) => setContent({ sectionsBefore })} /></div>
                <div className="grid gap-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-48 flex-1"><label htmlFor="ed-itens" className="mb-1.5 block text-sm font-semibold">Título dos valores</label><Input id="ed-itens" value={draft.content.itemsTitle} disabled={locked} maxLength={120} onChange={(event) => setContent({ itemsTitle: event.target.value })} /></div>
                  </div>
                  {budgetId && <div className="grid gap-2 rounded-md border p-3 text-sm">
                    <strong>Conferência interna · {proposal.budgetCode} v{proposal.budgetVersion}</strong>
                    {comparison ? <>
                    <p>Orçamento {formatMoney(comparison.base)} · Proposta {formatMoney(comparison.totalCents)} · Desconto {formatMoney(comparison.discountCents)} · Diferença {formatMoney(comparison.delta)}</p>
                    {comparison.changes.length ? <details><summary className="cursor-pointer font-medium text-amber-800">{comparison.changes.length} linha(s) para revisar</summary>
                    <ol className="max-h-60 divide-y overflow-auto">{comparison.changes.map(({before,after,fields},i)=><li key={i} className="py-2"><strong>{fields.join(", ")}</strong>{[before,after].map((row,k)=>row && <p key={k}>{k?"Proposta":"Orçamento"} · {row.description} · {row.quantity} {row.unit} × {formatMoney(row.unitPriceCents)}</p>)}</li>)}</ol>
                    </details>:<p>Os itens conferem com o orçamento.</p>}</>:<p>{source?.error?"Origem indisponível. Verifique o acesso ao orçamento antes de enviar.":"Conferindo itens…"}</p>}
                  </div>}
                  <ItemsEditor items={draft.content.items} disabled={locked} onChange={(items) => setContent({ items })} />
                  <div className="ml-auto grid w-full max-w-sm gap-2 text-sm">
                    <div className="flex items-center justify-between gap-3"><span>Subtotal</span><span className="tabular-nums">{formatMoney(totals.subtotalCents)}</span></div>
                    <div className="flex items-center justify-between gap-3"><label htmlFor="ed-desconto">Desconto (R$)</label><div className="w-36"><MoneyInput label="Desconto em reais" cents={draft.content.discountCents} disabled={locked} onChange={(discountCents) => setContent({ discountCents })} /></div></div>
                    <div className="flex items-center justify-between gap-3 border-t border-drap-300 pt-2 text-base font-semibold"><span>Total</span><span className="tabular-nums">{formatMoney(totals.totalCents)}</span></div>
                  </div>
                </div>
                <ParcelasEditor parcelas={draft.content.parcelas} totalCents={totals.totalCents} disabled={locked} onChange={(parcelas) => {
                  // Sem parcelas o campo sai do conteúdo: proposta sem cronograma fica igual às antigas.
                  const { parcelas: _anterior, ...rest } = draft.content;
                  void _anterior;
                  setDraft({ ...draft, content: parcelas?.length ? { ...rest, parcelas } : rest });
                }} />
                <div className="grid gap-2"><h3 className="text-sm font-semibold">Depois dos valores</h3><SectionsEditor label="depois dos valores" sections={draft.content.sectionsAfter} disabled={locked} onChange={(sectionsAfter) => setContent({ sectionsAfter })} /></div>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
                  <div><label htmlFor="ed-fechamento" className="mb-1.5 block text-sm font-medium">Fechamento</label><Textarea id="ed-fechamento" value={draft.content.closing} disabled={locked} maxLength={2000} rows={3} onChange={(event) => setContent({ closing: event.target.value })} /></div>
                  <div><label htmlFor="ed-validade" className="mb-1.5 block text-sm font-medium">Validade (dias)</label><Input id="ed-validade" type="number" min={1} max={365} value={draft.validityDays} disabled={locked} onChange={(event) => setDraft({ ...draft, validityDays: Math.min(365, Math.max(1, Math.round(Number(event.target.value) || 1))) })} /></div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="preview" className="mt-4">
            <div className="rounded-sm bg-white px-5 py-8 shadow-sm sm:px-10">
              <ProposalDocument data={{ code: proposal.code, title: draft.title, organizationName, timezone, recipientName: draft.recipientName, projectName: proposal.projectName, issuedAt: proposal.issuedAt, validityDays: draft.validityDays, content: draft.content }} />
            </div>
          </TabsContent>
        </Tabs>

        <div className="grid content-start gap-5">
          <Card>
            <CardHeader><CardTitle className="text-base">Enviar ao cliente</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              <div><label htmlFor="env-nome" className="mb-1.5 block text-sm font-medium">Nome</label><Input id="env-nome" value={draft.recipientName} disabled={locked} maxLength={160} autoComplete="off" onChange={(event) => setDraft({ ...draft, recipientName: event.target.value })} /></div>
              <div><label htmlFor="env-email" className="mb-1.5 block text-sm font-medium">E-mail</label><Input id="env-email" type="email" value={draft.recipientEmail} disabled={locked} maxLength={200} autoComplete="off" onChange={(event) => setDraft({ ...draft, recipientEmail: event.target.value })} /></div>
              <div><label htmlFor="env-whats" className="mb-1.5 block text-sm font-medium">WhatsApp</label><Input id="env-whats" type="tel" value={draft.recipientPhone} disabled={locked} maxLength={40} placeholder="(62) 99999-0000" autoComplete="off" onChange={(event) => setDraft({ ...draft, recipientPhone: event.target.value })} />{draft.recipientPhone && !phoneOk ? <p className="mt-1 text-xs text-drap-danger">Número incompleto: o WhatsApp abre para você escolher o contato.</p> : null}</div>
              <div><label htmlFor="env-mensagem" className="mb-1.5 block text-sm font-medium">Mensagem</label><Textarea id="env-mensagem" rows={5} value={shownMessage} disabled={!canSend} onChange={(event) => { setMessageTouched(true); setMessage(event.target.value); }} /><p className="mt-1 text-xs text-drap-500">O link da proposta vai no fim da mensagem.</p></div>
              {dirty && canSend ? <p className="text-xs text-drap-danger">Salve as alterações antes de enviar.</p> : null}
              <div className="grid gap-2">
                <Button onClick={() => void send("whatsapp")} disabled={!canSend || dirty || Boolean(busy)}>{busy === "send-whatsapp" ? <LoaderCircle className="animate-spin" /> : <MessageCircle />}Enviar por WhatsApp</Button>
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <Button variant="outline" onClick={() => void send("email")} disabled={!canSend || dirty || Boolean(busy) || !draft.recipientEmail}>{busy === "send-email" ? <LoaderCircle className="animate-spin" /> : <Mail />}Enviar por e-mail</Button>
                  <Button variant="outline" onClick={() => void send("email", "gmail")} disabled={!canSend || dirty || Boolean(busy) || !draft.recipientEmail} aria-label="Enviar pelo Gmail no navegador">Gmail</Button>
                </div>
                <Button variant="ghost" onClick={() => void send("link")} disabled={!canSend || dirty || Boolean(busy)}><Copy />Copiar link</Button>
              </div>
              {proposal.link ? <div className="grid gap-1"><label htmlFor="env-link" className="text-xs text-drap-500">Link do cliente</label><div className="flex gap-2"><Input id="env-link" readOnly value={proposal.link} onFocus={(event) => event.currentTarget.select()} className="text-xs" /><Button asChild variant="outline" size="icon"><a href={proposal.link} target="_blank" rel="noreferrer" aria-label="Abrir a página do cliente"><ExternalLink /></a></Button></div></div> : null}
            </CardContent>
          </Card>

          {canEdit && (proposal.status === "draft" || proposal.status === "scheduled") ? (
            <Card>
              <CardHeader><CardTitle className="text-base">Agendar envio</CardTitle></CardHeader>
              <CardContent>
                {proposal.status === "scheduled" ? (
                  <div className="grid gap-3 text-sm">
                    <p>Agendada para <strong>{formatDateTime(proposal.scheduledAt!)}</strong> por {proposal.scheduledChannel === "whatsapp" ? "WhatsApp" : "e-mail"}. Na hora marcada, você recebe o aviso nos lembretes com o envio pronto.</p>
                    <Button variant="outline" onClick={() => void unschedule()} disabled={Boolean(busy)}><X />Cancelar agendamento</Button>
                  </div>
                ) : (
                  <form onSubmit={schedule} className="grid gap-3">
                    <div><label htmlFor="ag-quando" className="mb-1.5 block text-sm font-medium">Data e hora</label><Input id="ag-quando" type="datetime-local" value={scheduleAt} onChange={(event) => setScheduleAt(event.target.value)} required /></div>
                    <div><label htmlFor="ag-canal" className="mb-1.5 block text-sm font-medium">Canal</label><NativeSelect id="ag-canal" value={scheduleChannel} onChange={(event) => setScheduleChannel(event.target.value as "whatsapp" | "email")} className="w-full"><option value="whatsapp">WhatsApp</option><option value="email">E-mail</option></NativeSelect></div>
                    <p className="text-xs leading-5 text-drap-500">O link só fica no ar depois do envio. Na hora marcada a proposta aparece em “Hora de enviar”, com a mensagem pronta.</p>
                    <Button type="submit" variant="outline" disabled={dirty || Boolean(busy)}>{busy === "schedule" ? <LoaderCircle className="animate-spin" /> : <CalendarClock />}Agendar envio</Button>
                  </form>
                )}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader><CardTitle className="text-base">Acompanhamento</CardTitle></CardHeader>
            <CardContent className="grid gap-4"><Timeline proposal={proposal} />{canEdit && proposal.status !== "accepted" && proposal.status !== "cancelled" ? <Button variant="ghost" className="w-fit text-drap-danger" onClick={() => void cancelProposal()} disabled={Boolean(busy)}><Trash2 />Cancelar proposta</Button> : null}</CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function ProposalsWorkspace({ projects, clients, query, canEdit, organizationName, timezone }: {
  projects: Project[]; clients: Client[]; query: string; canEdit: boolean; organizationName: string; timezone: string;
}) {
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const known = useRef<Map<string, { viewed: number | null; accepted: number | null }> | null>(null);
  const now = useNow();

  const load = useCallback(async () => {
    try {
      const body = await requestJson<{ proposals: Proposal[] }>("/api/proposals");
      // Aviso na hora: enquanto a aba está aberta, abertura e aceite viram notificação.
      if (known.current) {
        for (const item of body.proposals) {
          const before = known.current.get(item.id);
          if (!before) continue;
          if (item.acceptedAt && item.acceptedAt !== before.accepted) toast.success(`${item.code} aceita por ${item.acceptedName}`, { duration: 10_000 });
          else if (item.lastViewedAt && item.firstViewedAt && item.firstViewedAt !== before.viewed) toast.message(`O cliente abriu a proposta ${item.code}`, { description: item.title, duration: 10_000 });
        }
      }
      known.current = new Map(body.proposals.map((item) => [item.id, { viewed: item.firstViewedAt, accepted: item.acceptedAt }]));
      setProposals(body.proposals); setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar as propostas.");
    }
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => { void load(); }, 0);
    const interval = window.setInterval(() => { void load(); }, 60_000);
    return () => { window.clearTimeout(first); window.clearInterval(interval); };
  }, [load]);

  const onChanged = useCallback((proposal: Proposal) => {
    setProposals((current) => current ? [proposal, ...current.filter((item) => item.id !== proposal.id)].map((item) => item.id === proposal.id ? { ...item, ...proposal, unseenNotice: false } : item) : current);
    known.current?.set(proposal.id, { viewed: proposal.firstViewedAt, accepted: proposal.acceptedAt });
  }, []);

  const normalized = query.trim().toLocaleLowerCase("pt-BR");
  const rows = useMemo(() => (proposals ?? []).filter((proposal) => !normalized || `${proposal.code} ${proposal.title} ${proposal.recipientName} ${proposal.clientName ?? ""} ${proposal.projectName ?? ""}`.toLocaleLowerCase("pt-BR").includes(normalized)), [proposals, normalized]);
  const dueNow = rows.filter((proposal) => proposal.status === "scheduled" && proposal.scheduledAt !== null && proposal.scheduledAt <= now);

  if (selectedId) return <Editor key={selectedId} proposalId={selectedId} organizationName={organizationName} timezone={timezone} canEdit={canEdit} onBack={() => { setSelectedId(null); void load(); }} onChanged={onChanged} />;

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-drap-500">{proposals ? `${rows.length} proposta${rows.length === 1 ? "" : "s"}` : "Carregando…"}</p>
        {canEdit ? <Button onClick={() => setCreateOpen(true)}><Plus />Nova proposta</Button> : null}
      </div>
      {dueNow.length ? (
        <div role="status" className="grid gap-2 rounded-md border border-drap-accent bg-drap-accent px-4 py-3 text-sm text-white">
          <p className="flex items-center gap-2 font-medium"><CalendarClock className="size-4" />Hora de enviar</p>
          {dueNow.map((proposal) => <button key={proposal.id} type="button" onClick={() => setSelectedId(proposal.id)} className="w-fit text-left underline underline-offset-2">{proposal.code} — {proposal.title} · agendada para {formatDateTime(proposal.scheduledAt!)}</button>)}
        </div>
      ) : null}
      {error ? <Card><CardContent className="flex items-center gap-3 py-6 text-sm"><CircleAlert className="text-drap-danger" />{error}<Button variant="outline" size="sm" onClick={() => void load()}>Tentar de novo</Button></CardContent></Card> : null}
      {!proposals && !error ? <div className="grid min-h-48 place-items-center"><LoaderCircle className="animate-spin text-drap-600" aria-label="Carregando propostas" /></div> : null}
      {proposals && !rows.length ? (
        <Card><Empty className="min-h-64 border-0"><EmptyHeader><EmptyMedia variant="icon"><FileSignature /></EmptyMedia><EmptyTitle>{normalized ? "Nenhuma proposta encontrada" : "Nenhuma proposta ainda"}</EmptyTitle><EmptyDescription>{normalized ? "Nenhuma proposta tem esse código, título ou cliente." : "Crie a primeira a partir de um orçamento ou em branco, ajuste o texto e envie por WhatsApp ou e-mail."}</EmptyDescription></EmptyHeader>{canEdit && !normalized ? <Button onClick={() => setCreateOpen(true)}><Plus />Nova proposta</Button> : null}</Empty></Card>
      ) : null}
      {rows.length ? (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead className="pl-5">Proposta</TableHead><TableHead>Cliente</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Situação</TableHead><TableHead className="pr-5">Última novidade</TableHead></TableRow></TableHeader>
              <TableBody>
                {rows.map((proposal) => (
                  <TableRow key={proposal.id} className="cursor-pointer" onClick={() => setSelectedId(proposal.id)}>
                    <TableCell className="pl-5">
                      <button type="button" className="text-left" onClick={(event) => { event.stopPropagation(); setSelectedId(proposal.id); }}>
                        <span className="flex items-center gap-2 font-medium text-drap-900">{proposal.unseenNotice ? <span className="size-2 shrink-0 rounded-full bg-drap-accent" aria-label="Novidade" /> : null}{proposal.title}</span>
                        <span className="block text-xs text-drap-500">{proposal.code}{proposal.projectName ? ` · ${proposal.projectName}` : ""}</span>
                      </button>
                    </TableCell>
                    <TableCell>{proposal.recipientName || proposal.clientName || <span className="text-drap-500">Sem cliente</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(proposal.totalCents)}</TableCell>
                    <TableCell><StatusBadge proposal={proposal} /></TableCell>
                    <TableCell className="pr-5 text-sm text-drap-500">{proposal.acceptedAt ? `Aceita em ${formatDateTime(proposal.acceptedAt)}${proposal.acceptance?.budget === "aprovado" ? " · orçamento aprovado" : ""}` : proposal.lastViewedAt ? `Aberta em ${formatDateTime(proposal.lastViewedAt)}` : proposal.sentAt ? `Enviada em ${formatDateTime(proposal.sentAt)}` : proposal.scheduledAt ? `Envio em ${formatDateTime(proposal.scheduledAt)}` : `Editada em ${formatDateTime(proposal.updatedAt)}`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      ) : null}
      <CreateDialog open={createOpen} onOpenChange={setCreateOpen} projects={projects} clients={clients} onCreated={(proposal) => { setCreateOpen(false); onChanged(proposal); setSelectedId(proposal.id); toast.success(`${proposal.code} criada`); }} />
    </div>
  );
}
