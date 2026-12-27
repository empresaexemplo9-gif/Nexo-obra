"use client";

import { BrandLogo } from "@/components/brand-logo";
import { LogoDaEmpresa, useCoresDaEmpresa } from "@/components/marca-empresa";
import type { Ferramenta, MarcaDaEmpresa } from "@/lib/empresa-config";
import { aplicarMarca, type Marca } from "@/lib/marca";
import { ProjectEditor } from "@/components/project-editor";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpenText,
  Boxes,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  CheckCircle2,
  CircleDollarSign,
  ClipboardCheck,
  Clock3,
  FileStack,
  FolderOpen,
  HardHat,
  ListChecks,
  LoaderCircle,
  LockKeyhole,
  ReceiptText,
  ShieldCheck,
  TriangleAlert,
  UserRound,
  WalletCards,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { DiaryWorkspace } from "@/components/diary-workspace";
import { ComprasDaObra } from "@/components/obra/compras-da-obra";
import { EtapasMedicoes } from "@/components/obra/etapas-medicoes";
import { ResultadoCusto } from "@/components/obra/resultado-custo";
import { PortalManager } from "@/components/portal-manager";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { PautaSemanal } from "@/components/pauta-semanal";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PermissionModule, PermissionSet } from "@/lib/permissions";

type SessionData = {
  authenticated: boolean;
  marca?: Marca;
  signInPath?: string;
  member?: { role: string; permissions: PermissionSet };
  terms?: { accepted: boolean };
  authMethod?: string;
  organization?: { name: string; enabledTools?: Ferramenta[] };
  branding?: MarcaDaEmpresa;
};

type Project = {
  id: string;
  clientName: string | null;
  code: string;
  name: string;
  kind: "project" | "work";
  status: string;
  phase: string;
  progressPercent: number;
  ownerName: string | null;
  startDate: string | null;
  targetDate: string | null;
  budgetCents: number | null;
  externalFinancialCostCenterId: string | null;
};

type Task = {
  id: string;
  title: string;
  status: string;
  priority: string;
  assigneeName: string | null;
  dueAt: string | null;
};

type FinancialSummary = {
  currentBalance: number;
  receivables: number;
  payables: number;
  projected30d: number;
  overdueReceivables: number;
};

type HubState = {
  session: SessionData | null;
  project: Project | null;
  tasks: Task[];
  financial: FinancialSummary | null;
  financialMessage: string;
};

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const shortDate = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", year: "numeric" });

const statusLabels: Record<string, string> = {
  active: "Em andamento",
  on_hold: "Pausado",
  completed: "Concluído",
  archived: "Arquivado",
  todo: "A fazer",
  in_progress: "Em execução",
  blocked: "Bloqueada",
  done: "Concluída",
};

async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Não foi possível carregar os dados.");
  return body;
}

function formatDate(value: string | null) {
  return value ? shortDate.format(new Date(`${value.slice(0, 10)}T12:00:00`)) : "Não informado";
}

function can(session: SessionData | null, module: PermissionModule) {
  if (!session?.member?.permissions[module]?.view) return false;
  // Itens do menu que a empresa contratou. O superadministrador vê tudo.
  const ligadas = session.authMethod === "superadmin" ? null : session.organization?.enabledTools;
  if (!ligadas) return true;
  return module === "projects" ? ligadas.includes("projects") || ligadas.includes("works") : (ligadas as string[]).includes(module);
}

function StateBadge({ status }: { status: string }) {
  const positive = status === "completed" || status === "done";
  const warning = status === "blocked" || status === "on_hold";
  return (
    <Badge variant="outline" className={positive ? "border-drap-success/40 bg-drap-50 text-drap-success" : warning ? "border-drap-warning bg-drap-50 text-drap-900" : "border-drap-200 bg-drap-50 text-drap-700"}>
      {statusLabels[status] ?? status}
    </Badge>
  );
}

function MetricCard({ label, value, note, icon: Icon }: { label: string; value: string; note: string; icon: typeof Clock3 }) {
  return (
    <Card className="workspace-card border-border bg-white/90">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-drap-500">{label}</p><p className="metric-number mt-3 text-2xl font-semibold text-drap-950">{value}</p><p className="mt-2 text-xs text-drap-500">{note}</p></div>
          <span className="grid size-10 shrink-0 place-items-center rounded-md bg-drap-50 text-drap-700"><Icon className="size-5" /></span>
        </div>
      </CardContent>
    </Card>
  );
}

function ModuleCard({ title, description, status, icon: Icon, allowed = true }: { title: string; description: string; status: "Ativo" | "Próxima conexão" | "Restrito"; icon: typeof Clock3; allowed?: boolean }) {
  const effectiveStatus = allowed ? status : "Restrito";
  return (
    <div className="rounded-md border border-drap-200/80 bg-white p-4 shadow-none">
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-10 place-items-center rounded-md bg-drap-100 text-drap-700">{allowed ? <Icon className="size-5" /> : <LockKeyhole className="size-4" />}</span>
        <Badge variant="outline" className={effectiveStatus === "Ativo" ? "border-drap-200 bg-drap-50 text-drap-700" : effectiveStatus === "Restrito" ? "border-drap-200 bg-drap-50 text-drap-500" : "border-drap-200 bg-drap-50 text-drap-700"}>{effectiveStatus}</Badge>
      </div>
      <p className="mt-4 font-semibold text-drap-900">{title}</p>
      <p className="mt-1 text-sm leading-6 text-drap-500">{allowed ? description : "Seu perfil não pode visualizar esta área."}</p>
    </div>
  );
}

function LoadingHub() {
  return <main className="grid min-h-svh place-items-center bg-drap-deep"><div className="flex flex-col items-center gap-5"><BrandLogo variant="stacked" dark className="w-[200px]" /><LoaderCircle className="size-6 animate-spin text-drap-500" /><p className="text-sm text-drap-500">Organizando a central da obra…</p></div></main>;
}

export function ProjectHub({ projectId }: { projectId: string }) {
  const [state, setState] = useState<HubState>({ session: null, project: null, tasks: [], financial: null, financialMessage: "" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useCoresDaEmpresa(state.session?.branding);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const session = await readJson<SessionData>("/api/session");
      aplicarMarca(session.authenticated ? session.marca ?? "drap" : "drap");
      if (!session.authenticated || !session.terms?.accepted || !can(session, "projects")) {
        setState((current) => ({ ...current, session }));
        return;
      }
      const projectRequest = readJson<{ project: Project }>(`/api/projects/${projectId}`);
      const taskRequest = can(session, "tasks")
        ? readJson<{ tasks: Task[] }>(`/api/tasks?projectId=${encodeURIComponent(projectId)}`).then((value) => value.tasks)
        : Promise.resolve([] as Task[]);
      const financialRequest = can(session, "finance")
        ? readJson<FinancialSummary>("/api/integrations/drap/summary")
          .then((value) => ({ value, message: "" }))
          .catch((cause: Error) => ({ value: null, message: cause.message }))
        : Promise.resolve({ value: null, message: "" });
      const [projectResult, tasks, financialResult] = await Promise.all([projectRequest, taskRequest, financialRequest]);
      setState({ session, project: projectResult.project, tasks, financial: financialResult.value, financialMessage: financialResult.message });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível abrir esta central.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  // Depois de uma medição, só a ficha da obra é relida: a tela não volta ao carregamento.
  const refreshProject = useCallback(async () => {
    try {
      const { project } = await readJson<{ project: Project }>(`/api/projects/${projectId}`);
      setState((current) => ({ ...current, project }));
    } catch {
      // O avanço exibido fica como estava; a aba de etapas mostra o número atual.
    }
  }, [projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const openTasks = useMemo(() => state.tasks.filter((task) => task.status !== "done"), [state.tasks]);
  const finishedTasks = state.tasks.length - openTasks.length;
  const session = state.session;
  const project = state.project;

  if (loading) return <LoadingHub />;
  if (!session?.authenticated) return <main className="grid min-h-svh place-items-center bg-drap-950 p-5"><Card className="w-full max-w-md border-white/10 bg-drap-900 text-white"><CardContent className="p-8 text-center"><ShieldCheck className="mx-auto size-10 text-drap-300" /><h1 className="display-heading mt-5 text-3xl">Entre para abrir esta central</h1><p className="mt-3 text-sm leading-6 text-drap-300">O projeto permanece protegido dentro da empresa responsável.</p><Button asChild className="mt-6 w-full bg-white text-drap-950 hover:bg-drap-100"><a href={session?.signInPath ?? "/entrar"}>Acessar conta</a></Button></CardContent></Card></main>;
  if (!session.terms?.accepted) return <main className="grid min-h-svh place-items-center p-5"><Card className="max-w-md"><CardContent className="p-8 text-center"><ClipboardCheck className="mx-auto size-10 text-drap-600" /><h1 className="display-heading mt-5 text-3xl">Aceite necessário</h1><p className="mt-3 text-sm text-drap-500">Confirme os Termos de Uso na página inicial antes de abrir dados da empresa.</p><Button asChild className="mt-6"><Link href="/">Voltar para o início</Link></Button></CardContent></Card></main>;
  if (!can(session, "projects")) return <main className="grid min-h-svh place-items-center p-5"><Card className="max-w-md"><CardContent className="p-8 text-center"><LockKeyhole className="mx-auto size-10 text-drap-500" /><h1 className="display-heading mt-5 text-3xl">Área não liberada</h1><p className="mt-3 text-sm text-drap-500">O administrador da empresa não liberou projetos e obras para este acesso.</p><Button asChild variant="outline" className="mt-6"><Link href="/">Voltar</Link></Button></CardContent></Card></main>;
  if (error || !project) return <main className="grid min-h-svh place-items-center p-5"><Card className="max-w-md"><CardContent className="p-8 text-center"><TriangleAlert className="mx-auto size-10 text-drap-500" /><h1 className="display-heading mt-5 text-3xl">Central indisponível</h1><p className="mt-3 text-sm text-drap-500">{error || "Este projeto não foi encontrado na empresa atual."}</p><div className="mt-6 flex justify-center gap-3"><Button variant="outline" asChild><Link href="/">Voltar</Link></Button><Button onClick={() => void load()}>Tentar novamente</Button></div></CardContent></Card></main>;

  const budgetAllowed = can(session, "budgets");
  const tasksAllowed = can(session, "tasks");
  const financeAllowed = can(session, "finance");

  return (
    <main className="min-h-svh bg-background">
      <header className="border-b border-white/10 bg-drap-deep text-white shadow-none">
        <div className="flex items-center gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <Link href="/" aria-label="Voltar para a plataforma" className="grid size-10 place-items-center rounded-md border border-white/10 bg-white/[0.06] text-drap-300 transition hover:bg-white/10 hover:text-white"><ArrowLeft className="size-4" /></Link>
          {session.branding?.hasLogo ? <div className="w-[150px] sm:w-[180px]"><LogoDaEmpresa marca={session.branding} empresa={session.organization?.name ?? ""} /></div> : <BrandLogo variant="lockup" dark className="w-[170px] sm:w-[200px]" />}
          <div className="ml-auto min-w-0 text-right"><p className="truncate text-sm font-medium text-white">{session.organization?.name}</p><p className="text-xs text-drap-500">Central da obra</p></div>
        </div>
      </header>

      <section className="relative overflow-hidden bg-drap-deep px-4 pb-20 pt-10 text-white sm:px-6 lg:px-8">

        <div className="relative">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl">
              <div className="flex flex-wrap items-center gap-2"><Badge className="border-drap-300/20 bg-drap-300/10 text-drap-100">{project.kind === "work" ? <HardHat /> : <BriefcaseBusiness />}{project.kind === "work" ? "Obra" : "Projeto"}</Badge><StateBadge status={project.status} /><span className="text-xs font-semibold uppercase tracking-[0.18em] text-drap-500">{project.code}</span></div>
              <h1 className="display-heading mt-5 text-5xl sm:text-6xl">{project.name}</h1>
              {session?.member?.permissions.projects.edit && <div className="mt-4"><ProjectEditor project={project} onChanged={load} /></div>}
              <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-drap-300"><span className="flex items-center gap-2"><Building2 className="size-4 text-drap-300" />{project.clientName ?? "Cliente não informado ou não liberado"}</span><span className="flex items-center gap-2"><UserRound className="size-4 text-drap-300" />{project.ownerName ?? "Responsável não definido"}</span></p>
            </div>
            <div className="w-full max-w-sm rounded-md border border-white/10 bg-white/[0.06] p-5 backdrop-blur"><div className="flex items-end justify-between"><div><p className="text-xs uppercase tracking-[0.16em] text-drap-500">Avanço da obra</p><p className="metric-number mt-2 text-4xl font-semibold">{project.progressPercent}%</p></div><TargetMark value={project.progressPercent} /></div><Progress value={project.progressPercent} className="mt-5 h-2 bg-white/10 [&_[data-slot=progress-indicator]]:bg-drap-400" /></div>
          </div>
        </div>
      </section>

      <div className="relative -mt-10 px-4 pb-14 sm:px-6 lg:px-8">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard label="Fase atual" value={project.phase} note="Etapa registrada no projeto" icon={Boxes} />
          <MetricCard label="Prazo" value={formatDate(project.targetDate)} note={project.startDate ? `Início em ${formatDate(project.startDate)}` : "Data inicial não informada"} icon={CalendarDays} />
          <MetricCard label="Tarefas abertas" value={tasksAllowed ? String(openTasks.length) : "Restrito"} note={tasksAllowed ? `${finishedTasks} concluída(s)` : "Permissão definida pelo administrador"} icon={ListChecks} />
          <MetricCard label="Orçamento-base" value={budgetAllowed && project.budgetCents !== null ? currency.format(project.budgetCents / 100) : "Restrito"} note={budgetAllowed ? "Valor registrado no projeto" : "Permissão definida pelo administrador"} icon={CircleDollarSign} />
        </div>

        <Tabs defaultValue="resumo" className="mt-8">
          <TabsList variant="line" className="scrollbar-none h-auto w-full justify-start gap-5 overflow-x-auto border-b border-drap-200 bg-transparent px-1">
            <TabsTrigger value="resumo" className="px-1 pb-3">Resumo</TabsTrigger>
            <TabsTrigger value="semana" className="px-1 pb-3">Pauta semanal</TabsTrigger>
            <TabsTrigger value="planejamento" className="px-1 pb-3">Planejamento</TabsTrigger>
            <TabsTrigger value="etapas" className="px-1 pb-3">Etapas e medições</TabsTrigger>
            <TabsTrigger value="custos" className="px-1 pb-3">Custos e financeiro</TabsTrigger>
            <TabsTrigger value="registros" className="px-1 pb-3">Diário e registros</TabsTrigger>
            {can(session, "portal") && <TabsTrigger value="portal" className="px-1 pb-3">Portal do cliente</TabsTrigger>}
          </TabsList>

          <TabsContent value="resumo" className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_0.8fr]">
            <Card className="workspace-card border-border"><CardHeader><CardTitle className="flex items-center gap-2"><FolderOpen className="size-5 text-drap-600" />Ciclo desta obra</CardTitle><p className="text-sm leading-6 text-drap-500">Um único ponto para acompanhar planejamento, execução, custos e registros.</p></CardHeader><CardContent><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><ModuleCard title="Planejamento" description="Datas e tarefas do projeto." status="Ativo" icon={CalendarDays} allowed={can(session, "schedule")} /><ModuleCard title="Tarefas" description={`${state.tasks.length} tarefa(s) vinculada(s).`} status="Ativo" icon={ListChecks} allowed={tasksAllowed} /><ModuleCard title="Orçamento" description="Valor-base e versões do orçamento." status="Ativo" icon={ReceiptText} allowed={budgetAllowed} /><ModuleCard title="Financeiro" description="Integração oficial da empresa." status={state.financial ? "Ativo" : "Próxima conexão"} icon={WalletCards} allowed={financeAllowed} /><ModuleCard title="Diário de obra" description="Fotos, ocorrências, histórico e relatórios na aba Diário e registros." status="Ativo" icon={BookOpenText} allowed={can(session, "diary")} /><ModuleCard title="Medições" description="Etapas, avanço físico e curva S na aba Etapas e medições." status="Ativo" icon={ClipboardCheck} /><ModuleCard title="Compras" description="Pedidos desta obra na aba Diário e registros." status="Ativo" icon={Boxes} allowed={can(session, "purchases")} /><ModuleCard title="Arquivos" description="Documentos vinculados ao trabalho." status="Ativo" icon={FileStack} allowed={can(session, "files")} /></div></CardContent></Card>
            <Card className="workspace-card border-border"><CardHeader><CardTitle className="text-base">Ficha do trabalho</CardTitle></CardHeader><CardContent className="space-y-4 text-sm"><InfoRow label="Código" value={project.code} /><InfoRow label="Tipo" value={project.kind === "work" ? "Obra" : "Projeto"} /><InfoRow label="Situação" value={statusLabels[project.status] ?? project.status} /><InfoRow label="Fase" value={project.phase} /><InfoRow label="Responsável" value={project.ownerName ?? "Não definido"} /><InfoRow label="Início" value={formatDate(project.startDate)} /><InfoRow label="Prazo" value={formatDate(project.targetDate)} /></CardContent></Card>
          </TabsContent>

          <TabsContent value="semana" className="mt-6"><PautaSemanal key={projectId} projectId={projectId}/></TabsContent>
          <TabsContent value="planejamento" className="mt-6 grid gap-6 lg:grid-cols-[0.75fr_1.25fr]">
            <Card className="workspace-card border-border"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="size-5 text-drap-600" />Janela planejada</CardTitle></CardHeader><CardContent><div className="relative space-y-7 pl-8 before:absolute before:bottom-3 before:left-[0.7rem] before:top-3 before:w-px before:bg-drap-200"><TimelinePoint title="Início" value={formatDate(project.startDate)} active /><TimelinePoint title="Fase atual" value={project.phase} active /><TimelinePoint title="Entrega prevista" value={formatDate(project.targetDate)} /></div></CardContent></Card>
            <Card className="workspace-card border-border"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><ListChecks className="size-5 text-drap-600" />Tarefas vinculadas</CardTitle><p className="text-sm text-drap-500">Execução real organizada por prioridade, responsável e prazo.</p></CardHeader><CardContent>{tasksAllowed ? state.tasks.length ? <div className="space-y-3">{state.tasks.slice(0, 8).map((task) => <div key={task.id} className="flex flex-col gap-3 rounded-md border border-drap-100 bg-drap-50/70 p-4 sm:flex-row sm:items-center"><span className="grid size-9 place-items-center rounded-md bg-white text-drap-600 shadow-none">{task.status === "done" ? <CheckCircle2 className="size-4 text-drap-600" /> : <Clock3 className="size-4" />}</span><div className="min-w-0 flex-1"><p className="truncate font-medium text-drap-900">{task.title}</p><p className="mt-1 text-xs text-drap-500">{task.assigneeName ?? "Sem responsável"} · {task.dueAt ? formatDate(task.dueAt) : "Sem prazo"}</p></div><StateBadge status={task.status} /></div>)}</div> : <HonestMessage icon={ListChecks} title="Nenhuma tarefa vinculada" description="Cadastre as tarefas na plataforma para acompanhar a execução aqui." /> : <HonestMessage icon={LockKeyhole} title="Tarefas restritas" description="O administrador da empresa não liberou esta área para o seu acesso." />}</CardContent></Card>
          </TabsContent>

          <TabsContent value="etapas" className="mt-6">
            <EtapasMedicoes projectId={projectId} onChanged={() => void refreshProject()} />
          </TabsContent>

          <TabsContent value="custos" className="mt-6 grid gap-6 lg:grid-cols-2">
            <ResultadoCusto projectId={projectId} />
            <Card className="workspace-card border-border"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><ReceiptText className="size-5 text-drap-600" />Orçamento do projeto</CardTitle></CardHeader><CardContent>{budgetAllowed ? <><p className="metric-number text-4xl font-semibold text-drap-950">{project.budgetCents !== null ? currency.format(project.budgetCents / 100) : "Não informado"}</p><p className="mt-3 text-sm leading-6 text-drap-500">Valor-base cadastrado. As composições e versões detalhadas já podem ser administradas no módulo Orçamentos.</p><Button asChild variant="outline" className="mt-5"><Link href="/?module=budgets">Abrir orçamentos</Link></Button></> : <HonestMessage icon={LockKeyhole} title="Orçamento restrito" description="Seu nível de acesso não permite visualizar valores desta obra." />}</CardContent></Card>
            <Card className="workspace-card border-border"><CardHeader><CardTitle className="flex items-center gap-2 text-base"><WalletCards className="size-5 text-drap-600" />Financeiro da empresa</CardTitle><p className="text-xs leading-5 text-drap-500">Estes valores são da empresa inteira, não desta obra isoladamente.</p></CardHeader><CardContent>{!financeAllowed ? <HonestMessage icon={LockKeyhole} title="Financeiro restrito" description="Seu nível de acesso não permite visualizar dados financeiros." /> : state.financial ? <div className="grid grid-cols-2 gap-3"><FinancialValue label="Saldo atual" value={state.financial.currentBalance} /><FinancialValue label="A receber" value={state.financial.receivables} /><FinancialValue label="A pagar" value={state.financial.payables} /><FinancialValue label="Projeção 30 dias" value={state.financial.projected30d} /></div> : <HonestMessage icon={CircleDollarSign} title="Integração financeira pendente" description={state.financialMessage || "Conecte a fonte financeira oficial da empresa para consultar os valores."} />}{financeAllowed ? <><p className="mt-4 text-xs text-drap-500">Centro de custo desta obra: {project.externalFinancialCostCenterId ? "vinculado" : "ainda não vinculado"}.</p><Button asChild variant="outline" className="mt-4"><Link href={`/?module=finance&project=${project.id}`}>Abrir financeiro da obra</Link></Button></> : null}</CardContent></Card>
          </TabsContent>

          <TabsContent value="registros" className="mt-6 space-y-6">
            {can(session, "diary") ? <DiaryWorkspace projectId={projectId} canEdit={Boolean(session.member?.permissions.diary.edit)} /> : <HonestMessage icon={LockKeyhole} title="Diário restrito" description="O administrador da empresa precisa liberar a visualização do Diário de obra para este acesso." />}
            {can(session, "purchases") ? <ComprasDaObra projectId={projectId} /> : <HonestMessage icon={LockKeyhole} title="Compras restritas" description="O administrador da empresa não liberou Compras para este acesso." />}
          </TabsContent>
          {can(session, "portal") && <TabsContent value="portal" className="mt-6"><PortalManager projectId={projectId} canEdit={Boolean(session.member?.permissions.portal.edit)} canManage={Boolean(session.member?.permissions.portal.edit) && (session.member?.role === "owner" || (session.member?.role === "admin" && Boolean(session.member?.permissions.team.edit)))} canReadDiary={can(session, "diary")} /></TabsContent>}
        </Tabs>
      </div>
    </main>
  );
}

function TargetMark({ value }: { value: number }) {
  return <span className="grid size-12 place-items-center rounded-full border border-drap-300/20 bg-drap-300/10"><span className="size-3 rounded-full bg-drap-300 shadow-[0_0_0_6px_rgba(103,232,249,0.12)]" style={{ opacity: Math.max(0.35, value / 100) }} /></span>;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-5 border-b border-drap-100 pb-3 last:border-0 last:pb-0"><span className="text-drap-500">{label}</span><span className="text-right font-medium text-drap-900">{value}</span></div>;
}

function TimelinePoint({ title, value, active = false }: { title: string; value: string; active?: boolean }) {
  return <div className="relative"><span className={`absolute -left-8 top-1 grid size-6 place-items-center rounded-full border-4 border-white ${active ? "bg-drap-600" : "bg-drap-300"}`} /><p className="text-xs font-semibold uppercase tracking-[0.14em] text-drap-500">{title}</p><p className="mt-1 font-medium text-drap-900">{value}</p></div>;
}

function HonestMessage({ icon: Icon, title, description }: { icon: typeof Clock3; title: string; description: string }) {
  return <div className="rounded-md border border-dashed border-drap-200 bg-drap-50/70 p-6 text-center"><Icon className="mx-auto size-8 text-drap-500" /><p className="mt-4 font-medium text-drap-800">{title}</p><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-drap-500">{description}</p></div>;
}

function FinancialValue({ label, value }: { label: string; value: number }) {
  return <div className="rounded-md bg-drap-50 p-4"><p className="text-xs text-drap-500">{label}</p><p className="metric-number mt-2 text-lg font-semibold text-drap-900">{currency.format(value)}</p></div>;
}
