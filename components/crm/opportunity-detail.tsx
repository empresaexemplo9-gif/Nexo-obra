"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleAlert, LoaderCircle, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { localDateInput } from "@/components/tasks-workspace";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ACTIVITY_KINDS, LOST_STAGE, activityKindLabels, sourceLabel } from "@/lib/crm";

import { ActivityTimeline, Loading, SectionTitle, api, dateTime, errorText, money, type Activity, type Opportunity } from "./shared";

// Ficha da oportunidade: os dados, o que já foi conversado e o registro do próximo contato.

export function OpportunityDetail({ opportunity, stageLabels, canEdit, canConvert, moving, onBack, onEdit, onConvert, onDelete, onMove, onOpenClient }: {
  opportunity: Opportunity; stageLabels: Map<string, string>; canEdit: boolean; canConvert: boolean; moving: boolean;
  onBack: () => void; onEdit: () => void; onConvert: () => void; onDelete: () => void;
  onMove: (stage: string) => void; onOpenClient: (clientId: string) => void;
}) {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [truncated, setTruncated] = useState<{ total: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  // A hora sugerida é a de quando o formulário abre (ou é limpo depois de salvar).
  const [formState, setFormState] = useState(() => ({ key: 0, when: localDateInput(new Date().toISOString()) }));

  const load = useCallback(async () => {
    setError("");
    try {
      const result = await api<{ activities: Activity[]; total: number; truncated: boolean }>(`/api/crm/${opportunity.id}/atividades`);
      setActivities(result.activities);
      setTruncated(result.truncated ? { total: result.total } : null);
    } catch (cause) { setError(errorText(cause, "Não foi possível carregar o histórico.")); }
    finally { setLoading(false); }
  }, [opportunity.id]);
  // A etapa entra na dependência: mudar de etapa grava uma linha nova no histórico.
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, opportunity.stage]);

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || saving) return;
    const data = new FormData(event.currentTarget);
    const when = String(data.get("occurredAt") ?? "");
    setSaving(true); setFormError("");
    try {
      await api(`/api/crm/${opportunity.id}/atividades`, { method: "POST", body: JSON.stringify({
        kind: data.get("kind"), summary: data.get("summary"),
        ...(when ? { occurredAt: new Date(when).toISOString() } : {}),
      }) });
      toast.success("Contato registrado");
      setFormState((current) => ({ key: current.key + 1, when: localDateInput(new Date().toISOString()) }));
      await load();
    } catch (cause) { setFormError(errorText(cause, "Não foi possível registrar o contato.")); }
    finally { setSaving(false); }
  }

  const converted = Boolean(opportunity.wonProjectId);
  const facts: [string, React.ReactNode][] = [
    ["Cliente", opportunity.clientId
      ? <Button variant="link" className="h-auto p-0 text-left" onClick={() => onOpenClient(opportunity.clientId!)}>{opportunity.clientName ?? "Abrir ficha"}</Button>
      : "Sem cliente"],
    ["Valor estimado", money(opportunity.estimatedValueCents)],
    ["Probabilidade", `${opportunity.probabilityPercent}%`],
    ["Responsável", opportunity.ownerName ?? "Sem responsável"],
    ["Origem", sourceLabel(opportunity.source)],
    ["Próximo passo", opportunity.nextAction ? `${opportunity.nextAction} · ${dateTime(opportunity.nextActionAt)}` : "Sem próximo passo"],
    ["Criada em", dateTime(opportunity.createdAt)],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}><ArrowLeft />Voltar ao funil</Button>
          <h1 className="display-heading mt-1 break-words text-3xl text-drap-950">{opportunity.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-drap-500">
            <Badge variant="outline">{stageLabels.get(opportunity.stage) ?? opportunity.stage}</Badge>
            {converted ? <span>Convertida em {opportunity.wonProjectName ?? "projeto"}</span> : null}
          </p>
        </div>
        {canEdit && !converted ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onEdit}><Pencil />Editar</Button>
            {canConvert && opportunity.stage !== LOST_STAGE ? <Button variant="outline" onClick={onConvert}>Converter em projeto<ArrowRight /></Button> : null}
            <Button variant="outline" onClick={onDelete}><Trash2 />Excluir</Button>
          </div>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2 2xl:grid-cols-3">
        <section className="min-w-0 space-y-3">
          <SectionTitle>Dados</SectionTitle>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">
            {facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-drap-500">{label}</dt><dd className="min-w-0 break-words text-drap-950">{value}</dd></div>)}
          </dl>
          {opportunity.stage === LOST_STAGE ? (
            <Alert><CircleAlert /><AlertDescription><span className="font-medium">Motivo da perda:</span> {opportunity.lostReason || "não informado"}</AlertDescription></Alert>
          ) : null}
          {canEdit && !converted ? (
            <div className="space-y-1.5 pt-2">
              <Label htmlFor="ficha-etapa">Mover para a etapa</Label>
              <NativeSelect id="ficha-etapa" className="w-full sm:w-64" value={opportunity.stage} disabled={moving} aria-busy={moving} onChange={(event) => onMove(event.target.value)}>
                {Array.from(stageLabels, ([value, label]) => <NativeSelectOption key={value} value={value}>{label}</NativeSelectOption>)}
              </NativeSelect>
            </div>
          ) : null}
        </section>

        {canEdit ? (
          <section className="min-w-0 space-y-3">
            <SectionTitle>Registrar contato</SectionTitle>
            <form key={formState.key} onSubmit={register} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="contato-tipo">Tipo</Label>
                  <NativeSelect id="contato-tipo" name="kind" className="w-full" defaultValue="call">
                    {ACTIVITY_KINDS.map((kind) => <NativeSelectOption key={kind} value={kind}>{activityKindLabels[kind]}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="contato-data">Quando</Label>
                  <Input id="contato-data" name="occurredAt" type="datetime-local" defaultValue={formState.when} required />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contato-resumo">Resumo</Label>
                <Textarea id="contato-resumo" name="summary" required minLength={2} maxLength={2000} rows={4} placeholder="O que foi conversado e o que ficou combinado" />
              </div>
              {formError ? <p role="alert" className="text-sm text-destructive">{formError}</p> : null}
              <Button type="submit" disabled={saving}>{saving ? <LoaderCircle className="animate-spin" /> : <Check />}Registrar contato</Button>
            </form>
          </section>
        ) : null}

        <section className="min-w-0 space-y-3 lg:col-span-2 2xl:col-span-1">
          <SectionTitle count={truncated?.total ?? activities.length}>Histórico</SectionTitle>
          {loading ? <Loading>Carregando histórico…</Loading>
            : error ? <div className="space-y-2"><p role="alert" className="text-sm text-drap-700">{error}</p><Button variant="outline" size="sm" onClick={() => void load()}>Tentar novamente</Button></div>
            : !activities.length ? <p className="py-4 text-sm text-drap-500">Nenhum contato registrado nesta oportunidade.</p>
            : <>
                <ActivityTimeline activities={activities} />
                {truncated ? <p className="text-xs text-drap-500">Mostrando os {activities.length} contatos mais recentes de {truncated.total}.</p> : null}
              </>}
        </section>
      </div>
    </div>
  );
}
