"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { ArrowLeft, LoaderCircle, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { stageLabel } from "@/lib/crm";
import { formatDateTime, proposalStatusLabels, type ProposalStatus } from "@/lib/proposals";

import { ActivityTimeline, Loading, SectionTitle, api, errorText, money, type Activity, type Client, type Opportunity } from "./shared";

// Clientes do CRM: a lista e a ficha de cada um, com tudo o que a empresa já fez com ele.

type ClientRecord = { id: string; name: string; document: string | null; email: string | null; phone: string | null; notes: string };
type History = {
  client: ClientRecord; opportunities: Opportunity[]; activities: Activity[]; activitiesTotal: number; activitiesTruncated: boolean;
  projects: { id: string; code: string; name: string; kind: string; status: string; phase: string; budgetCents: number }[] | null;
  proposals: { id: string; code: string; title: string; status: string; totalCents: number; sentAt: number | null; acceptedAt: number | null }[] | null;
};

const projectStatus: Record<string, string> = { active: "Em andamento", paused: "Pausado", completed: "Concluído", done: "Concluído", archived: "Arquivado", cancelled: "Cancelado" };

export function ClientsList({ clients, query, canEdit, onOpen, onCreate }: {
  clients: Client[]; query: string; canEdit: boolean; onOpen: (clientId: string) => void; onCreate: () => void;
}) {
  const normalized = query.trim().toLocaleLowerCase("pt-BR");
  const filtered = clients.filter((client) => `${client.name} ${client.email ?? ""} ${client.phone ?? ""} ${client.document ?? ""}`.toLocaleLowerCase("pt-BR").includes(normalized));
  if (!clients.length) {
    return (
      <div className="py-8">
        <p className="font-medium text-drap-950">Nenhum cliente cadastrado</p>
        <p className="mt-1 text-sm text-drap-500">Cadastre o primeiro cliente para abrir oportunidades e propostas.</p>
        {canEdit ? <Button className="mt-4" onClick={onCreate}>Cadastrar cliente</Button> : null}
      </div>
    );
  }
  if (!filtered.length) return <p className="py-6 text-sm text-drap-500">Nenhum cliente corresponde à busca.</p>;
  return (
    <Table>
      <TableHeader><TableRow><TableHead>Cliente</TableHead><TableHead className="hidden sm:table-cell">E-mail</TableHead><TableHead className="hidden md:table-cell">Telefone</TableHead><TableHead className="hidden lg:table-cell">CPF/CNPJ</TableHead><TableHead className="text-right"><span className="sr-only">Ações</span></TableHead></TableRow></TableHeader>
      <TableBody>{filtered.map((client) => (
        <TableRow key={client.id}>
          <TableCell className="whitespace-normal break-words font-medium">{client.name}<span className="block text-xs font-normal text-drap-500 sm:hidden">{[client.email, client.phone].filter(Boolean).join(" · ") || "Sem contato cadastrado"}</span></TableCell>
          <TableCell className="hidden break-all sm:table-cell">{client.email || "—"}</TableCell>
          <TableCell className="hidden md:table-cell">{client.phone || "—"}</TableCell>
          <TableCell className="hidden lg:table-cell">{client.document || "—"}</TableCell>
          <TableCell className="text-right"><Button size="sm" variant="outline" aria-label={`Abrir ficha de ${client.name}`} onClick={() => onOpen(client.id)}>Abrir ficha</Button></TableCell>
        </TableRow>
      ))}</TableBody>
    </Table>
  );
}

export function ClientDetail({ clientId, canEdit, reloadKey, onBack, onEdit, onDelete, onOpenOpportunity }: {
  clientId: string; canEdit: boolean; reloadKey: number; onBack: () => void;
  onEdit: (client: ClientRecord) => void; onDelete: (client: ClientRecord) => void; onOpenOpportunity: (opportunity: Opportunity) => void;
}) {
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try { setHistory(await api<History>(`/api/clients/${clientId}/historico`)); }
    catch (cause) { setError(errorText(cause, "Não foi possível carregar a ficha do cliente.")); }
  }, [clientId]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, reloadKey]);

  const back = <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}><ArrowLeft />Voltar aos clientes</Button>;
  if (error && !history) return <div className="space-y-3">{back}<p role="alert" className="text-sm text-drap-700">{error}</p><Button variant="outline" onClick={() => void load()}>Tentar novamente</Button></div>;
  if (!history) return <div className="space-y-3">{back}<Loading>Carregando ficha…</Loading></div>;

  const { client, opportunities, activities, projects, proposals } = history;
  const facts: [string, string][] = [
    ["E-mail", client.email || "Não informado"], ["Telefone", client.phone || "Não informado"],
    ["CPF/CNPJ", client.document || "Não informado"],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">{back}<h1 className="display-heading mt-1 break-words text-3xl text-drap-950">{client.name}</h1></div>
        {canEdit ? <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => onEdit(client)}><Pencil />Editar</Button><Button variant="outline" onClick={() => onDelete(client)}><Trash2 />Excluir</Button></div> : null}
      </div>
      {error ? <p role="alert" className="text-sm text-drap-700">{error}</p> : null}

      <div className="grid gap-6 lg:grid-cols-2 2xl:grid-cols-3">
        <section className="min-w-0 space-y-3">
          <SectionTitle>Dados</SectionTitle>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[7rem_minmax(0,1fr)]">
            {facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-drap-500">{label}</dt><dd className="min-w-0 break-words text-drap-950">{value}</dd></div>)}
          </dl>
          {client.notes ? <p className="whitespace-pre-line break-words text-sm leading-6 text-drap-800">{client.notes}</p> : null}
        </section>

        <section className="min-w-0 space-y-3">
          <SectionTitle count={opportunities.length}>Oportunidades</SectionTitle>
          {opportunities.length ? (
            <ul className="divide-y divide-drap-200">{opportunities.map((opportunity) => (
              <li key={opportunity.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <Button variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={() => onOpenOpportunity(opportunity)}>{opportunity.title}</Button>
                  <p className="text-xs text-drap-500">{money(opportunity.estimatedValueCents)} · {opportunity.ownerName ?? "Sem responsável"}</p>
                </div>
                <Badge variant="outline">{stageLabel(opportunity.stage)}</Badge>
              </li>
            ))}</ul>
          ) : <p className="py-2 text-sm text-drap-500">Nenhuma oportunidade com este cliente.</p>}
        </section>

        <section className="min-w-0 space-y-3">
          <SectionTitle count={projects?.length}>Projetos e obras</SectionTitle>
          {projects === null ? <p className="py-2 text-sm text-drap-500">Seu acesso não inclui projetos.</p>
            : projects.length ? (
              <ul className="divide-y divide-drap-200">{projects.map((project) => (
                <li key={project.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0"><p className="break-words text-sm font-medium text-drap-950">{project.code} · {project.name}</p><p className="text-xs text-drap-500">{project.kind === "work" ? "Obra" : "Projeto"}{project.budgetCents ? ` · ${money(project.budgetCents)}` : ""}</p></div>
                  <Badge variant="outline">{projectStatus[project.status] ?? project.status}</Badge>
                </li>
              ))}</ul>
            ) : <p className="py-2 text-sm text-drap-500">Nenhum projeto deste cliente.</p>}
        </section>

        <section className="min-w-0 space-y-3">
          <SectionTitle count={proposals?.length}>Propostas</SectionTitle>
          {proposals === null ? <p className="py-2 text-sm text-drap-500">Seu acesso não inclui propostas.</p>
            : proposals.length ? (
              <ul className="divide-y divide-drap-200">{proposals.map((proposal) => (
                <li key={proposal.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0"><p className="break-words text-sm font-medium text-drap-950">{proposal.code} · {proposal.title}</p><p className="text-xs text-drap-500">{money(proposal.totalCents)}{proposal.acceptedAt ? ` · aceita em ${formatDateTime(proposal.acceptedAt)}` : proposal.sentAt ? ` · enviada em ${formatDateTime(proposal.sentAt)}` : ""}</p></div>
                  <Badge variant="outline">{proposalStatusLabels[proposal.status as ProposalStatus] ?? proposal.status}</Badge>
                </li>
              ))}</ul>
            ) : <p className="py-2 text-sm text-drap-500">Nenhuma proposta para este cliente.</p>}
        </section>

        <section className="min-w-0 space-y-3 lg:col-span-2">
          <SectionTitle count={history.activitiesTotal}>Histórico de relacionamento</SectionTitle>
          {activities.length ? <ActivityTimeline activities={activities} showOpportunity /> : <p className="py-2 text-sm text-drap-500">Nenhum contato registrado. Os contatos são registrados na ficha de cada oportunidade.</p>}
          {history.activitiesTruncated ? <p className="text-xs text-drap-500">Mostrando os {activities.length} contatos mais recentes de {history.activitiesTotal}.</p> : null}
        </section>
      </div>
    </div>
  );
}

/** Cadastro e edição do cliente. */
export function ClientFormDialog({ open, editing, onClose, onSaved }: {
  open: boolean; editing: ClientRecord | Client | null; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const notes = editing && "notes" in editing ? editing.notes : undefined;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    setSaving(true); setError("");
    try {
      await api(editing ? `/api/clients/${editing.id}` : "/api/clients", { method: editing ? "PATCH" : "POST", body: JSON.stringify({
        name: form.get("name"), email: form.get("email") || null, phone: form.get("phone") || null, document: form.get("document") || null,
        ...(notes !== undefined || !editing ? { notes: String(form.get("notes") ?? "") } : {}),
      }) });
      toast.success(editing ? "Cliente atualizado" : "Cliente cadastrado");
      await onSaved();
      onClose();
    } catch (cause) { setError(errorText(cause, "Não foi possível salvar o cliente.")); }
    finally { setSaving(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!value && !saving) { setError(""); onClose(); } }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{editing ? "Editar cliente" : "Cadastrar cliente"}</DialogTitle><DialogDescription>Os dados ficam disponíveis nos projetos, oportunidades e propostas desta empresa.</DialogDescription></DialogHeader>
        <form key={editing?.id ?? "novo"} onSubmit={save}>
          <fieldset disabled={saving} className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="cliente-nome">Nome</Label><Input id="cliente-nome" name="name" required minLength={2} maxLength={160} defaultValue={editing?.name ?? ""} /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="cliente-email">E-mail</Label><Input id="cliente-email" name="email" type="email" maxLength={254} defaultValue={editing?.email ?? ""} /></div>
              <div className="space-y-1.5"><Label htmlFor="cliente-telefone">Telefone</Label><Input id="cliente-telefone" name="phone" type="tel" maxLength={32} defaultValue={editing?.phone ?? ""} /></div>
            </div>
            <div className="space-y-1.5"><Label htmlFor="cliente-documento">CPF/CNPJ</Label><Input id="cliente-documento" name="document" maxLength={24} defaultValue={editing?.document ?? ""} /></div>
            {notes !== undefined || !editing ? <div className="space-y-1.5"><Label htmlFor="cliente-notas">Observações</Label><Textarea id="cliente-notas" name="notes" maxLength={4000} rows={3} defaultValue={notes ?? ""} /></div> : null}
            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            <Button type="submit" className="w-full">{saving ? <LoaderCircle className="animate-spin" /> : null}Salvar cliente</Button>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export type { ClientRecord };
