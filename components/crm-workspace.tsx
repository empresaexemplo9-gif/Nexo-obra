"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, CircleAlert, LoaderCircle, Plus, Target } from "lucide-react";
import { toast } from "sonner";

import { localDateInput } from "@/components/tasks-workspace";
import { ClientsDirectory } from "@/components/clients-directory";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { CRM_STAGES, LOST_STAGE, SOURCE_SUGGESTIONS, WON_STAGE, isClosedStage, sourceLabel, stageLabel } from "@/lib/crm";
import { lerValorBrasileiro } from "@/lib/drap-envelope";

// CRM: funil por etapa, ficha da oportunidade com o histórico de contatos, ficha do
// cliente e indicadores. Uma tela por vez — abrir uma ficha troca o conteúdo, não empilha
// janela sobre janela.

type ListResult = { opportunities: Opportunity[]; stages: string[]; total?: number; truncated?: boolean };
type View = { type: "opportunity"; opportunity: Opportunity } | { type: "client"; clientId: string } | null;

function localDate(value: string | null) {
  if (!value) return "Sem próximo passo";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Sem data" : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function CrmWorkspace({ clients, members, query, canEdit, canConvert = canEdit, onProjectsChanged }: {
  clients: Client[]; members: Member[]; query: string; canEdit: boolean; canConvert?: boolean; onProjectsChanged: () => Promise<void>;
}) {
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [stages, setStages] = useState<string[]>(CRM_STAGES.map((stage) => stage.value));
  const [cut, setCut] = useState<{ shown: number; total: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Opportunity | null>(null);
  const [convert, setConvert] = useState<Opportunity | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<{ editing: Opportunity | null } | null>(null);
  const [convert, setConvert] = useState<Opportunity | null>(null);
  const [losing, setLosing] = useState<Opportunity | null>(null);
  const [removing, setRemoving] = useState<Opportunity | null>(null);
  const [clientForm, setClientForm] = useState<{ editing: ClientRecord | null } | null>(null);
  const [removingClient, setRemovingClient] = useState<ClientRecord | null>(null);

  const reload = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams();
      if (stageFilter) params.set("stage", stageFilter);
      if (ownerFilter) params.set("owner", ownerFilter);
      const result = await api<ListResult>(`/api/crm${params.size ? `?${params.toString()}` : ""}`);
      setOpportunities(result.opportunities); setStages(result.stages);
      setCut(result.truncated ? { shown: result.opportunities.length, total: result.total ?? result.opportunities.length } : null);
    } catch (cause) { setError(errorText(cause, "Não foi possível carregar o funil.")); }
    finally { setLoading(false); }
  }, [stageFilter, ownerFilter]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void reload(); }, 0);
    return () => window.clearTimeout(timer);
  }, [reload]);

  /** Depois de qualquer escrita: lista, ficha aberta e ficha do cliente voltam do servidor. */
  const refresh = useCallback(async (opportunityId?: string) => {
    await reload();
    setClientReload((key) => key + 1);
    if (!opportunityId) return;
    try {
      const { opportunity } = await api<{ opportunity: Opportunity }>(`/api/crm/${opportunityId}`);
      setView((current) => (current?.type === "opportunity" && current.opportunity.id === opportunityId ? { type: "opportunity", opportunity } : current));
    } catch { /* a lista já foi recarregada; a ficha mantém o que tinha */ }
  }, [reload]);

  const stageLabels = useMemo(() => new Map(stages.map((stage) => [stage, stageLabel(stage)])), [stages]);
  const normalized = query.trim().toLocaleLowerCase("pt-BR");
  const filtered = useMemo(() => opportunities.filter((item) => !normalized || `${item.title} ${item.clientName ?? ""} ${item.ownerName ?? ""}`.toLocaleLowerCase("pt-BR").includes(normalized)), [opportunities, normalized]);
  const columns = stageFilter ? [stageFilter] : stages;
  const ownerOptions = useMemo(() => {
    const known = new Map(members.map((member) => [member.id, member.name]));
    for (const item of opportunities) if (item.ownerMemberId && !known.has(item.ownerMemberId)) known.set(item.ownerMemberId, item.ownerName ?? "Responsável removido");
    return Array.from(known, ([id, name]) => ({ id, name }));
  }, [members, opportunities]);

  async function createOpportunity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canEdit || saving) return; setSaving(true);
    const data = new FormData(event.currentTarget);
    // Texto livre no padrão brasileiro: "85.000,50" é oitenta e cinco mil. Number() lia NaN
    // ou trocava o milhar pelo decimal, e a oportunidade ia para o funil com valor errado.
    const rawValue = String(data.get("estimatedValue") ?? "").trim();
    const estimatedValue = rawValue ? lerValorBrasileiro(rawValue) : 0;
    if (estimatedValue === null || estimatedValue < 0) { toast.error("Informe o valor estimado em reais, por exemplo 85.000,50."); return; }
    const stage = String(data.get("stage") ?? "new");
    setSaving(true);
    try {
      await api(editing ? `/api/crm/${editing.id}` : "/api/crm", { method: editing ? "PATCH" : "POST", body: JSON.stringify({
        clientId: data.get("clientId"), title: data.get("title"), stage: data.get("stage"),
        estimatedValueCents: Math.round(Number(data.get("estimatedValue") || 0) * 100),
        probabilityPercent: Number(data.get("probability") || 0),
        ownerMemberId: data.get("ownerMemberId") === "none" ? null : data.get("ownerMemberId"),
        nextAction: data.get("nextAction") || null,
        nextActionAt: data.get("nextActionAt") ? new Date(String(data.get("nextActionAt"))).toISOString() : null,
        source: String(data.get("source") ?? "").trim(),
        ...(stage === LOST_STAGE ? { lostReason: String(data.get("lostReason") ?? "").trim() } : {}),
      }) });
      setCreateOpen(false); toast.success(editing ? "Oportunidade atualizada" : "Oportunidade criada"); await reload();
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : "Não foi possível criar a oportunidade."); }
    finally { setSaving(false); }
  }

  async function moveStage(item: Opportunity, stage: string, lostReason?: string) {
    if (moving || stage === item.stage) return;
    // Perda sem motivo não é aceita pelo servidor: a tela pergunta antes de mover.
    if (stage === LOST_STAGE && !lostReason) { setLosing(item); return; }
    setMoving(item.id);
    try {
      await api(`/api/crm/${item.id}`, { method: "PATCH", body: JSON.stringify({
        stage, probabilityPercent: stage === WON_STAGE ? 100 : item.probabilityPercent, ...(lostReason ? { lostReason } : {}),
      }) });
      setLosing(null);
      toast.success(`Movida para ${stageLabel(stage)}`);
      await refresh(item.id);
    } catch (cause) { toast.error(errorText(cause, "Não foi possível mover a oportunidade.")); }
    finally { setMoving(null); }
  }

  async function convertOpportunity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!convert || !canConvert || saving) return; setSaving(true);
    const data = new FormData(event.currentTarget);
    try {
      await api(`/api/crm/${convert.id}`, { method: "POST", body: JSON.stringify({
        code: data.get("code"), projectName: data.get("projectName") || undefined,
        kind: data.get("kind"), targetDate: data.get("targetDate") || null,
      }) });
      toast.success("Oportunidade convertida em trabalho");
      const id = convert.id;
      setConvert(null);
      await refresh(id);
      await onProjectsChanged();
    } catch (cause) { toast.error(errorText(cause, "Não foi possível converter a oportunidade.")); }
    finally { setSaving(false); }
  }

  async function removeOpportunity() {
    if (!removing || saving) return;
    setSaving(true);
    try {
      await api(`/api/crm/${removing.id}`, { method: "DELETE" });
      toast.success("Oportunidade excluída");
      setView((current) => (current?.type === "opportunity" && current.opportunity.id === removing.id ? null : current));
      setRemoving(null);
      await refresh();
    } catch (cause) { toast.error(errorText(cause, "Não foi possível excluir a oportunidade.")); }
    finally { setSaving(false); }
  }

  async function removeClient() {
    if (!removingClient || saving) return;
    setSaving(true);
    try {
      await api(`/api/clients/${removingClient.id}`, { method: "DELETE" });
      toast.success("Cliente excluído");
      setView(null); setRemovingClient(null);
      await onProjectsChanged();
      await reload();
    } catch (cause) { toast.error(errorText(cause, "Não foi possível excluir o cliente.")); }
    finally { setSaving(false); }
  }

  const openOpportunity = (opportunity: Opportunity) => setView({ type: "opportunity", opportunity });
  const openClient = (clientId: string) => setView({ type: "client", clientId });

  function card(item: Opportunity) {
    return (
      <li key={item.id} className="rounded-md border border-drap-200 bg-card p-3">
        <Button variant="link" className="h-auto whitespace-normal p-0 text-left font-medium leading-5 text-drap-950" onClick={() => openOpportunity(item)}>{item.title}</Button>
        <p className="mt-1 break-words text-xs text-drap-500">{item.clientName ?? "Sem cliente"} · {item.ownerName ?? "Sem responsável"}</p>
        <p className="mt-2 text-sm font-semibold tabular-nums">{money(item.estimatedValueCents)} <span className="font-normal text-drap-500">· {item.probabilityPercent}%</span></p>
        {item.stage === LOST_STAGE ? <p className="mt-2 break-words text-xs leading-5 text-drap-600">Motivo: {item.lostReason || "não informado"}</p>
          : item.wonProjectId ? <p className="mt-2 break-words text-xs font-medium text-drap-700">Convertida: {item.wonProjectName}</p>
          : <p className="mt-2 break-words text-xs leading-5 text-drap-600">{item.nextAction ? `${item.nextAction} · ${dateTime(item.nextActionAt)}` : "Sem próximo passo"}</p>}
        {canEdit && !item.wonProjectId ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <NativeSelect size="sm" aria-label={`Etapa de ${item.title}`} value={item.stage} disabled={moving !== null} aria-busy={moving === item.id} onChange={(event) => void moveStage(item, event.target.value)}>
              {Array.from(stageLabels, ([value, text]) => <NativeSelectOption key={value} value={value}>{text}</NativeSelectOption>)}
            </NativeSelect>
            {canConvert && item.stage !== LOST_STAGE ? <Button size="sm" variant="outline" onClick={() => setConvert(item)}>Converter<ArrowRight /></Button> : null}
          </div>
        ) : null}
      </li>
    );
  }

  const funnel = loading ? <p role="status" className="flex items-center gap-2 py-8 text-sm text-drap-500"><LoaderCircle className="size-4 animate-spin" />Carregando funil…</p>
    : error ? <div className="space-y-3 py-4"><p role="alert" className="flex items-center gap-2 text-sm text-drap-700"><CircleAlert className="size-4" />{error}</p><Button variant="outline" onClick={() => void reload()}>Tentar novamente</Button></div>
    : !opportunities.length && !stageFilter && !ownerFilter ? (
      <Empty><EmptyHeader><EmptyMedia variant="icon"><Target /></EmptyMedia><EmptyTitle>Nenhuma oportunidade cadastrada</EmptyTitle><EmptyDescription>{clients.length ? "Abra a primeira oportunidade para acompanhar a negociação até o fechamento." : "Cadastre um cliente e depois abra a primeira oportunidade."}</EmptyDescription></EmptyHeader></Empty>
    ) : (
      <div className={stageFilter ? "" : "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6"}>
        {columns.map((stage) => {
          const items = filtered.filter((item) => item.stage === stage);
          return (
            <section key={stage} className="min-w-0" aria-label={`Etapa ${stageLabels.get(stage) ?? stage}`}>
              <div className="mb-2 flex items-baseline justify-between gap-2 border-b border-drap-200 pb-2">
                <h2 className="text-sm font-semibold">{stageLabels.get(stage) ?? stageLabel(stage)} <span className="font-normal text-drap-500">{items.length}</span></h2>
                <p className="text-xs tabular-nums text-drap-500">{money(items.reduce((sum, item) => sum + item.estimatedValueCents, 0))}</p>
              </div>
              {items.length ? <ul className={stageFilter ? "grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" : "space-y-2"}>{items.map(card)}</ul>
                : <p className="py-3 text-xs text-drap-500">{normalized || ownerFilter ? "Nada com este filtro." : isClosedStage(stage) ? "Nenhuma ainda." : "Nenhuma oportunidade nesta etapa."}</p>}
            </section>
          );
        })}
      </div>
    );

  const editing = form?.editing ?? null;

  return <div className="space-y-5">
    <div className="hoikos-module-heading flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="eyebrow text-hoikos-600">Comercial</p><h1 className="display-heading mt-2 text-4xl text-hoikos-950">CRM e clientes</h1><p className="mt-2 text-sm text-hoikos-500">Funil persistente, próximos passos e conversão direta em projeto ou obra.</p></div>{canEdit ? <Button onClick={() => { setEditing(null); setCreateOpen(true); }} disabled={!clients.length}><Plus />Nova oportunidade</Button> : null}</div>
    <ClientsDirectory clients={clients} query={query} canEdit={canEdit} onChanged={onProjectsChanged} />
    <div className="grid gap-3 sm:grid-cols-3"><Card className="p-5"><p className="text-sm text-hoikos-500">Oportunidades abertas</p><p className="metric-number mt-2 text-2xl font-semibold">{opportunities.filter((item) => item.stage !== "won" && item.stage !== "lost").length}</p></Card><Card className="p-5"><p className="text-sm text-hoikos-500">Valor em aberto</p><p className="metric-number mt-2 text-2xl font-semibold">{money(openValue)}</p></Card><Card className="p-5"><p className="text-sm text-hoikos-500">Valor ponderado</p><p className="metric-number mt-2 text-2xl font-semibold">{money(weighted)}</p></Card></div>
    {loading ? <Card className="p-8 text-center text-sm text-hoikos-500"><LoaderCircle className="mx-auto mb-3 animate-spin" />Carregando funil…</Card> : error ? <Card className="p-6"><p className="flex items-center gap-2 text-sm text-hoikos-700"><CircleAlert className="size-4" />{error}</p><Button variant="outline" className="mt-4" onClick={() => void reload()}>Tentar novamente</Button></Card> : !opportunities.length ? <Card className="p-8 text-center"><Target className="mx-auto size-8 text-hoikos-500" /><p className="mt-3 font-medium">Nenhuma oportunidade cadastrada</p><p className="mt-1 text-sm text-hoikos-500">Cadastre um cliente e abra a primeira oportunidade real.</p></Card> : <div className="grid gap-4 lg:grid-cols-3 xl:grid-cols-6">{Array.from(labels.entries()).map(([stage, label]) => <section key={stage} className="min-w-0"><div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-semibold">{label}</h2><Badge variant="outline">{filtered.filter((item) => item.stage === stage).length}</Badge></div><div className="space-y-2">{filtered.filter((item) => item.stage === stage).map((item) => <Card key={item.id}><CardContent className="p-4"><p className="font-medium leading-5">{item.title}</p><p className="mt-1 text-xs text-hoikos-500">{item.clientName ?? "Sem cliente"}</p><p className="mt-3 font-semibold">{money(item.estimatedValueCents)}</p><p className="mt-1 text-xs text-hoikos-500">{item.probabilityPercent}% · {item.ownerName ?? "Sem responsável"}</p><p className="mt-3 text-xs leading-5 text-hoikos-600">{item.nextAction || "Sem próximo passo"}<br />{localDate(item.nextActionAt)}</p>{canEdit && !item.wonProjectId ? <div className="mt-3 space-y-2"><Button size="sm" variant="outline" className="w-full" onClick={() => { setEditing(item); setCreateOpen(true); }}>Editar oportunidade</Button><select aria-label={`Etapa de ${item.title}`} value={item.stage} onChange={(event) => void changeStage(item, event.target.value)} className="h-9 w-full rounded-md border border-hoikos-200 bg-white px-2 text-xs">{Array.from(labels.entries()).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>{canConvert && item.stage !== "lost" ? <Button size="sm" variant="outline" className="w-full" onClick={() => setConvert(item)}>Converter <ArrowRight /></Button> : null}</div> : item.wonProjectId ? <p className="mt-3 text-xs font-medium text-hoikos-700">Convertida: {item.wonProjectName}</p> : null}</CardContent></Card>)}</div></section>)}</div>}
    <Dialog open={createOpen} onOpenChange={value => { if (!saving) setCreateOpen(value); }}><DialogContent><DialogHeader><DialogTitle>{editing ? "Editar oportunidade" : "Nova oportunidade"}</DialogTitle><DialogDescription>Registre apenas uma oportunidade comercial real.</DialogDescription></DialogHeader><form key={editing?.id ?? "new"} onSubmit={createOpportunity} className="space-y-4"><Field label="Título" name="title" defaultValue={editing?.title} required /><Choice label="Cliente" name="clientId" defaultValue={editing?.clientId ?? undefined} options={clients.map((client) => ({ value: client.id, label: client.name }))} required /><Choice label="Etapa" name="stage" options={editing ? Array.from(labels, ([value, label]) => ({ value, label })) : defaultStages.filter((stage) => stage.value !== "won" && stage.value !== "lost")} defaultValue={editing?.stage ?? "new"} /><div className="grid gap-4 sm:grid-cols-2"><Field label="Valor estimado (R$)" name="estimatedValue" type="number" defaultValue={editing ? String(editing.estimatedValueCents / 100) : undefined} /><Field label="Probabilidade (%)" name="probability" type="number" defaultValue={editing ? String(editing.probabilityPercent) : undefined} /></div><Choice label="Responsável" name="ownerMemberId" options={[{ value: "none", label: "Sem responsável" }, ...(editing?.ownerMemberId && !members.some(member => member.id === editing.ownerMemberId) ? [{ value: editing.ownerMemberId, label: editing.ownerName ?? "Responsável atual" }] : []), ...members.map((member) => ({ value: member.id, label: member.name }))]} defaultValue={editing?.ownerMemberId ?? "none"} /><Field label="Próximo passo" name="nextAction" defaultValue={editing?.nextAction ?? undefined} /><Field label="Data do próximo passo" name="nextActionAt" type="datetime-local" defaultValue={localDateInput(editing?.nextActionAt ?? null)} /><Button type="submit" className="w-full" disabled={saving}>{saving ? <LoaderCircle className="animate-spin" /> : <Check />}Salvar oportunidade</Button></form></DialogContent></Dialog>
    <Dialog open={Boolean(convert)} onOpenChange={(open) => { if (!open) setConvert(null); }}><DialogContent><DialogHeader><DialogTitle>Converter sem recadastrar</DialogTitle><DialogDescription>O cliente, responsável e valor seguem para o novo trabalho.</DialogDescription></DialogHeader><form onSubmit={convertOpportunity} className="space-y-4"><Field label="Código do trabalho" name="code" placeholder="ARQ-001" required /><Field label="Nome do projeto/obra" name="projectName" defaultValue={convert?.title} required /><Choice label="Tipo" name="kind" options={[{ value: "project", label: "Projeto" }, { value: "work", label: "Obra" }]} defaultValue="project" /><Field label="Prazo alvo" name="targetDate" type="date" /><Button type="submit" className="w-full" disabled={saving}>{saving ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}Converter</Button></form></DialogContent></Dialog>
  </div>;
}

function OpportunityForm({ editing, clients, members, stageLabels, saving, onSubmit }: {
  editing: Opportunity | null; clients: Client[]; members: Member[]; stageLabels: Map<string, string>; saving: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [stage, setStage] = useState(editing?.stage ?? "new");
  const stageOptions = editing
    ? Array.from(stageLabels, ([value, label]) => ({ value, label }))
    : CRM_STAGES.filter((item) => !isClosedStage(item.value)).map((item) => ({ value: item.value as string, label: item.label as string }));
  const owners = [
    { value: "none", label: "Sem responsável" },
    ...(editing?.ownerMemberId && !members.some((member) => member.id === editing.ownerMemberId) ? [{ value: editing.ownerMemberId, label: editing.ownerName ?? "Responsável atual" }] : []),
    ...members.map((member) => ({ value: member.id, label: member.name })),
  ];
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label="Título" name="title" defaultValue={editing?.title} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice label="Cliente" name="clientId" defaultValue={editing?.clientId ?? undefined} options={clients.map((client) => ({ value: client.id, label: client.name }))} required />
        <div className="space-y-1.5">
          <Label htmlFor="crm-stage">Etapa</Label>
          <NativeSelect id="crm-stage" name="stage" className="w-full" value={stage} onChange={(event) => setStage(event.target.value)}>
            {stageOptions.map((option) => <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>)}
          </NativeSelect>
        </div>
        <Field label="Valor estimado (R$)" name="estimatedValue" placeholder="0,00" defaultValue={editing ? (editing.estimatedValueCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : undefined} />
        <Field label="Probabilidade (%)" name="probability" type="number" defaultValue={editing ? String(editing.probabilityPercent) : undefined} />
        <Choice label="Responsável" name="ownerMemberId" options={owners} defaultValue={editing?.ownerMemberId ?? "none"} />
        <div className="space-y-1.5">
          <Label htmlFor="crm-source">Origem</Label>
          <Input id="crm-source" name="source" list="crm-origens" maxLength={80} placeholder={sourceLabel("")} defaultValue={editing?.source ?? ""} />
          <datalist id="crm-origens">{SOURCE_SUGGESTIONS.map((source) => <option key={source} value={source} />)}</datalist>
        </div>
        <Field label="Próximo passo" name="nextAction" defaultValue={editing?.nextAction ?? undefined} />
        <Field label="Data do próximo passo" name="nextActionAt" type="datetime-local" defaultValue={localDateInput(editing?.nextActionAt ?? null)} />
      </div>
      {stage === LOST_STAGE ? (
        <div className="space-y-1.5"><Label htmlFor="crm-lostReason">Motivo da perda</Label><Textarea id="crm-lostReason" name="lostReason" required minLength={3} maxLength={800} rows={2} defaultValue={editing?.lostReason ?? ""} /></div>
      ) : null}
      <Button type="submit" className="w-full" disabled={saving}>{saving ? <LoaderCircle className="animate-spin" /> : <Check />}Salvar oportunidade</Button>
    </form>
  );
}

function Field({ label, name, type = "text", required, placeholder, defaultValue }: { label: string; name: string; type?: string; required?: boolean; placeholder?: string; defaultValue?: string }) {
  return <div><label htmlFor={`crm-${name}`} className="mb-1.5 block text-sm font-medium">{label}</label><Input id={`crm-${name}`} name={name} type={type} step={type === "number" ? (name === "estimatedValue" ? "0.01" : "1") : undefined} min={type === "number" ? 0 : undefined} max={name === "probability" ? 100 : undefined} required={required} placeholder={placeholder} defaultValue={defaultValue} /></div>;
}

function Choice({ label, name, options, required, defaultValue }: { label: string; name: string; options: { value: string; label: string }[]; required?: boolean; defaultValue?: string }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`crm-${name}`}>{label}</Label>
      <NativeSelect id={`crm-${name}`} name={name} className="w-full" required={required} defaultValue={defaultValue ?? options[0]?.value}>
        {options.map((option) => <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>)}
      </NativeSelect>
    </div>
  );
}
