"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  BookCopy,
  Calculator,
  Check,
  ChevronRight,
  CircleAlert,
  Download,
  FileSpreadsheet,
  FolderPlus,
  LibraryBig,
  LoaderCircle,
  PackagePlus,
  Plus,
  Percent,
  Search,
  Send,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_SINAPI_UF, UFS } from "@/lib/integrations/sinapi-contract";
import { SinapiReferenceBrowser } from "@/components/sinapi-reference-browser";
import { lerValorBrasileiro } from "@/lib/drap-envelope";
import type { TipoDeCusto } from "@/lib/orcamento-analise";
import type { ComposicaoBdi } from "@/lib/orcamento-bdi";
import { BdiDialog } from "@/components/orcamento/bdi-dialog";
import { currency, ehEtapa, etapasDe, inputNumber, mensagemDe, moneyToCents, MOTIVO_TRAVADO, porcento, reais, requestJson, type Budget, type BudgetItem } from "@/components/orcamento/comum";
import { CamposDeClassificacao, ItemDialog } from "@/components/orcamento/item-dialog";
import { ItensTabela, ordemAposMover } from "@/components/orcamento/itens-tabela";
import { AnalisePainel, CompararPainel, CurvaAbcPainel } from "@/components/orcamento/paineis";

type Project = { id: string; code: string; name: string; kind: "project" | "work" };
type CatalogItem = {
  id: string; code: string; description: string; category: string; unit: string;
  unitCostCents: number; defaultUnitPriceCents: number | null; source: string;
};
type SinapiItem = {
  code: string; description: string; unit: string; unitCostCents: number;
  referenceMonth: string; state: string; regime: "Desonerado" | "NaoDesonerado"; sourceReference: string;
};
type DraftItem = {
  code: string | null; description: string; unit: string; quantity: number;
  unitCostCents: number; unitPriceCents: number | null; source: "manual" | "library" | "sinapi" | "goinfra";
  sourceReference?: string | null; kind?: "item" | "group"; parentItemId?: string | null; costType?: TipoDeCusto; calcMemory?: string;
};
type GoinfraItem = { code: string; description: string; unit: string; unitCostCents: number; label: string; sourceReference: string };
type DetailTab = "itens" | "abc" | "comparar" | "analise";

const statusLabels: Record<string, string> = { draft: "Rascunho", sent: "Enviado", approved: "Aprovado", rejected: "Recusado", archived: "Arquivado" };
const regimeLabel = (value: string) => value === "Desonerado" ? "Desonerado" : "Não desonerado";

/** Texto digitado ou colado (importação em lote): aí vale a convenção brasileira. */
function numberValue(value: FormDataEntryValue | string | null, fallback = 0) {
  // "1.234,5" virava NaN e caía no valor padrão sem aviso.
  return lerValorBrasileiro(String(value ?? "")) ?? fallback;
}

function parseBulk(text: string): DraftItem[] {
  const items: DraftItem[] = [];
  text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach((line, index) => {
    const separator = line.includes("\t") ? "\t" : ";";
    const [code, description, unit = "un", quantity = "1", cost = "0", price = ""] = line.split(separator).map((cell) => cell.trim());
    if (index === 0 && /descri[cç][aã]o/i.test(description ?? "")) return;
    if (!description || description.length < 2) return;
    items.push({ code: code || null, description, unit: unit || "un", quantity: Math.max(0.0001, numberValue(quantity, 1)), unitCostCents: moneyToCents(cost), unitPriceCents: price ? moneyToCents(price) : null, source: "manual" });
  });
  return items;
}

function BudgetStatus({ status }: { status: string }) {
  const color = status === "approved" ? "border-drap-success bg-drap-success text-white" : status === "rejected" ? "border-drap-danger bg-drap-danger text-white" : status === "sent" ? "border-drap-accent bg-drap-accent text-white" : "border-drap-300 bg-drap-mist text-drap-950";
  return <Badge variant="outline" className={color}>{statusLabels[status] ?? status}</Badge>;
}

export function BudgetsWorkspace({ projects, query, canEdit, podeComprar }: { projects: Project[]; query: string; canEdit: boolean; podeComprar?:boolean }) {
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [library, setLibrary] = useState<CatalogItem[]>([]);
  const [items, setItems] = useState<BudgetItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [loadedItemsId, setLoadedItemsId] = useState<string | null>(null);
  const [itemsError, setItemsError] = useState("");
  const [error, setError] = useState("");
  const [newBudgetOpen, setNewBudgetOpen] = useState(false);
  const [itemOpen, setItemOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [sinapiOpen, setSinapiOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [saveInLibrary, setSaveInLibrary] = useState(false);
  const [sinapiItems, setSinapiItems] = useState<SinapiItem[]>([]);
  const [sinapiMessage, setSinapiMessage] = useState("");
  const [sinapiLoading, setSinapiLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>("itens");
  const [editing, setEditing] = useState<BudgetItem | null>(null);
  const [removing, setRemoving] = useState<BudgetItem | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [bdiOpen, setBdiOpen] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  const [goinfraOpen, setGoinfraOpen] = useState(false);
  const [goinfraItems, setGoinfraItems] = useState<GoinfraItem[]>([]);
  const [goinfraMessage, setGoinfraMessage] = useState("");
  const [goinfraLoading, setGoinfraLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const selected = budgets.find((budget) => budget.id === selectedId) ?? null;

  const loadBase = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [budgetData, libraryData] = await Promise.all([
        requestJson<{ budgets: Budget[] }>(`/api/budgets?selectedId=${encodeURIComponent(new URLSearchParams(window.location.search).get("budget")??"")}`),
        requestJson<{ items: CatalogItem[] }>("/api/budget-library"),
      ]);
      setBudgets(budgetData.budgets); setLibrary(libraryData.items);
      setSelectedId((current) => {
        const id=current??new URLSearchParams(window.location.search).get("budget");
        return id && budgetData.budgets.some(b=>b.id===id)?id:budgetData.budgets[0]?.id??null;
      });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível carregar os orçamentos."); }
    finally { setLoading(false); }
  }, []);

  /** Atualiza os cabeçalhos (totais, BDI) sem trocar a tela pelo carregamento inicial. */
  const refreshBudgets = useCallback(async () => {
    try { setBudgets((await requestJson<{ budgets: Budget[] }>(`/api/budgets?selectedId=${encodeURIComponent(new URLSearchParams(window.location.search).get("budget")??"")}`)).budgets); }
    catch (cause) { toast.warning("A alteração foi salva, mas os totais não foram atualizados.", { description: mensagemDe(cause, "Recarregue a página.") }); }
  }, []);

  const loadItems = useCallback(async (budgetId: string, signal?: AbortSignal) => {
    setItemsLoading(true); setItemsError("");
    try {
      const result = await requestJson<{ items: BudgetItem[] }>(`/api/budgets/${budgetId}/items`, { signal });
      if (!signal?.aborted) { setItems(result.items); setLoadedItemsId(budgetId); }
    }
    catch (cause) {
      if (!signal?.aborted) { setItems([]); setLoadedItemsId(budgetId); setItemsError(cause instanceof Error ? cause.message : "Não foi possível carregar os itens."); }
    }
    finally { if (!signal?.aborted) setItemsLoading(false); }
  }, []);

  useEffect(() => { const timer = window.setTimeout(() => void loadBase(), 0); return () => window.clearTimeout(timer); }, [loadBase]);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void loadItems(selectedId, controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [loadItems, selectedId]);

  const filteredBudgets = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("pt-BR");
    return budgets.filter((budget) => !normalized || `${budget.code} ${budget.projectName ?? ""}`.toLocaleLowerCase("pt-BR").includes(normalized));
  }, [budgets, query]);
  const filteredLibrary = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("pt-BR");
    return library.filter((item) => !normalized || `${item.code} ${item.description} ${item.category}`.toLocaleLowerCase("pt-BR").includes(normalized));
  }, [library, query]);
  const bulkItems = useMemo(() => parseBulk(bulkText), [bulkText]);

  async function createBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!canEdit || saving) return; setSaving(true);
    const data = new FormData(event.currentTarget);
    try {
      const result = await requestJson<{ budget: Budget }>("/api/budgets", { method: "POST", body: JSON.stringify({ projectId: data.get("projectId"), code: data.get("code"), bdiPercent: inputNumber(data.get("bdiPercent")), marginPercent: inputNumber(data.get("marginPercent")) }) });
      toast.success("Orçamento criado", { description: `${result.budget.code} · versão ${result.budget.version}` });
      setNewBudgetOpen(false); await loadBase(); setSelectedId(result.budget.id);
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : "Não foi possível criar o orçamento."); }
    finally { setSaving(false); }
  }

  async function addItems(nextItems: DraftItem[]) {
    if (saving) throw new Error("Aguarde o envio anterior terminar.");
    if (!canEdit || !selected || selected.status !== "draft" || nextItems.length === 0) {
      // Antes o erro só ia para o console: o clique parecia não fazer nada.
      const motivo = "Selecione um rascunho disponível para adicionar itens.";
      toast.error(motivo);
      throw new Error(motivo);
    }
    setSaving(true);
    try {
      const result = await requestJson<{ items: BudgetItem[] }>(`/api/budgets/${selected.id}/items`, { method: "POST", body: JSON.stringify({ items: nextItems }) });
      setItems(result.items); await loadBase(); toast.success(nextItems.length === 1 ? "Item adicionado" : `${nextItems.length} itens importados`);
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : "Não foi possível adicionar os itens."); throw cause; }
    finally { setSaving(false); }
  }

  async function addManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const item: DraftItem = { code: String(data.get("code") || "") || null, description: String(data.get("description") || ""), unit: String(data.get("unit") || "un"), quantity: inputNumber(data.get("quantity"), 1), unitCostCents: moneyToCents(data.get("unitCost")), unitPriceCents: data.get("unitPrice") ? moneyToCents(data.get("unitPrice")) : null, source: "manual", costType: String(data.get("costType") || "servico") as TipoDeCusto, parentItemId: String(data.get("parentItemId") || "") || null, calcMemory: String(data.get("calcMemory") || "") };
    try {
      await addItems([item]);
      if (saveInLibrary && item.code) {
        await requestJson("/api/budget-library", { method: "POST", body: JSON.stringify({ code: item.code, description: item.description, unit: item.unit, category: String(data.get("category") || "Geral"), unitCostCents: item.unitCostCents, defaultUnitPriceCents: item.unitPriceCents }) }).then(() => loadBase()).catch((cause: Error) => toast.warning("Item incluído no orçamento, mas não salvo na biblioteca.", { description: cause.message }));
      }
      setItemOpen(false); setSaveInLibrary(false);
    } catch { /* addItems already reports the error */ }
  }

  async function createLibraryItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true);
    const data = new FormData(event.currentTarget);
    try {
      await requestJson("/api/budget-library", { method: "POST", body: JSON.stringify({ code: data.get("code"), description: data.get("description"), category: data.get("category"), unit: data.get("unit"), unitCostCents: moneyToCents(data.get("unitCost")), defaultUnitPriceCents: data.get("unitPrice") ? moneyToCents(data.get("unitPrice")) : null }) });
      toast.success("Item salvo na biblioteca"); setLibraryOpen(false); await loadBase();
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : "Não foi possível salvar o item."); }
    finally { setSaving(false); }
  }

  async function updateStatus(status: "sent" | "approved" | "rejected" | "archived") {
    if (!selected || !canEdit || saving) return;
    setSaving(true);
    try { await requestJson(`/api/budgets/${selected.id}`, { method: "PATCH", body: JSON.stringify({ status }) }); await loadBase(); toast.success(status === "sent" ? "Orçamento marcado como enviado" : status === "approved" ? "Aprovação registrada" : "Situação atualizada"); }
    catch (cause) { toast.error(cause instanceof Error ? cause.message : "Não foi possível atualizar o orçamento."); }
    finally { setSaving(false); }
  }

  async function copyVersion() {
    if (!selected || !canEdit || saving) return;
    setSaving(true);
    try {
      const result = await requestJson<{ budget: Budget }>(`/api/budgets/${selected.id}/copy`, { method: "POST" });
      await loadBase(); setSelectedId(result.budget.id); toast.success("Nova versão criada com os itens da anterior");
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : "Não foi possível copiar a versão."); }
    finally { setSaving(false); }
  }

  async function searchSinapi(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSinapiLoading(true); setSinapiMessage(""); setSinapiItems([]);
    const data = new FormData(event.currentTarget);
    try {
      const params = new URLSearchParams({ q: String(data.get("q")), uf: String(data.get("uf")), referenceMonth: String(data.get("referenceMonth")), regime: String(data.get("regime")) });
      const result = await requestJson<{ items: SinapiItem[] }>(`/api/integrations/sinapi/items?${params}`);
      setSinapiItems(result.items); if (!result.items.length) setSinapiMessage("Nenhum item encontrado para esses filtros.");
    } catch (cause) { setSinapiMessage(cause instanceof Error ? cause.message : "Não foi possível consultar a SINAPI."); }
    finally { setSinapiLoading(false); }
  }

  /** Escrita num rascunho: devolve as linhas atualizadas e refaz os totais do cabeçalho. */
  async function writeItems(run: () => Promise<{ items: BudgetItem[] }>, done: string, failure: string) {
    if (!selected || !canEdit || saving) return false;
    setSaving(true);
    try {
      const result = await run();
      // Sem as linhas na resposta, a tela relê do servidor em vez de mostrar o estado antigo.
      if (Array.isArray(result?.items)) setItems(result.items); else await loadItems(selected.id);
      await refreshBudgets(); toast.success(done);
      return true;
    } catch (cause) { toast.error(mensagemDe(cause, failure)); return false; }
    finally { setSaving(false); }
  }

  async function saveItem(item: BudgetItem, changes: Record<string, unknown>) {
    const url = `/api/budgets/${selected?.id}/items/${item.id}`;
    if (await writeItems(() => requestJson(url, { method: "PATCH", body: JSON.stringify(changes) }), ehEtapa(item) ? "Etapa atualizada" : "Item atualizado", "Não foi possível salvar o item.")) setEditing(null);
  }

  async function removeItem(item: BudgetItem) {
    const url = `/api/budgets/${selected?.id}/items/${item.id}`;
    await writeItems(() => requestJson(url, { method: "DELETE" }), ehEtapa(item) ? "Etapa excluída; os itens ficaram sem etapa" : "Item excluído", "Não foi possível excluir.");
    setRemoving(null);
  }

  async function moveItem(item: BudgetItem, direction: -1 | 1) {
    const ids = ordemAposMover(items, item, direction);
    if (!ids) return;
    const url = `/api/budgets/${selected?.id}/items/order`;
    await writeItems(() => requestJson(url, { method: "PUT", body: JSON.stringify({ ids }) }), "Ordem atualizada", "Não foi possível reordenar.");
  }

  async function createStage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const description = String(new FormData(event.currentTarget).get("description") || "");
    const url = `/api/budgets/${selected?.id}/items`;
    if (await writeItems(() => requestJson(url, { method: "POST", body: JSON.stringify({ items: [{ kind: "group", description }] }) }), "Etapa criada", "Não foi possível criar a etapa.")) setStageOpen(false);
  }

  async function saveBdi(changes: { bdiPercent?: number; bdiBreakdown?: ComposicaoBdi; marginPercent: number }) {
    if (!selected || !canEdit || saving) return;
    setSaving(true);
    try {
      await requestJson(`/api/budgets/${selected.id}`, { method: "PATCH", body: JSON.stringify(changes) });
      setBdiOpen(false); toast.success("BDI e margem atualizados");
      await Promise.all([refreshBudgets(), loadItems(selected.id)]);
    } catch (cause) { toast.error(mensagemDe(cause, "Não foi possível atualizar BDI e margem.")); }
    finally { setSaving(false); }
  }

  async function exportExcel() {
    if (!selected || exporting) return;
    setExporting(true);
    try {
      const response = await fetch(`/api/budgets/${selected.id}/xlsx`, { cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? "Não foi possível exportar a planilha.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url; link.download = `orcamento-${selected.code}-v${selected.version}.xlsx`;
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    } catch (cause) { toast.error(mensagemDe(cause, "Não foi possível exportar a planilha.")); }
    finally { setExporting(false); }
  }

  async function searchGoinfra(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setGoinfraLoading(true); setGoinfraMessage(""); setGoinfraItems([]);
    try {
      const result = await requestJson<{ items: GoinfraItem[]; emptyReason: string | null }>(`/api/budgets/goinfra?${new URLSearchParams({ q: String(new FormData(event.currentTarget).get("q") ?? "") })}`);
      setGoinfraItems(result.items); if (!result.items.length) setGoinfraMessage(result.emptyReason ?? "Nenhum item encontrado.");
    } catch (cause) { setGoinfraMessage(mensagemDe(cause, "Não foi possível consultar a GOINFRA.")); }
    finally { setGoinfraLoading(false); }
  }

  /** Leva da Curva ABC ou da Análise até a linha de origem, na aba Itens. */
  function goToItem(itemId: string) {
    setDetailTab("itens"); setHighlightId(itemId);
    window.setTimeout(() => {
      const row = document.getElementById(`orcamento-item-${itemId}`);
      row?.scrollIntoView({ block: "center" }); row?.focus();
    }, 50);
  }

  const stages = etapasDe(items);
  const draft = selected?.status === "draft";

  if (loading) return <Card><Empty className="min-h-72 border-0"><LoaderCircle className="size-7 animate-spin text-drap-600" /><p className="text-sm text-drap-500">Carregando orçamentos…</p></Empty></Card>;
  if (error) return <Card><Empty className="min-h-72 border-0"><EmptyHeader><EmptyMedia variant="icon"><CircleAlert /></EmptyMedia><EmptyTitle>Não foi possível carregar</EmptyTitle><EmptyDescription>{error}</EmptyDescription></EmptyHeader><Button onClick={() => void loadBase()}>Tentar novamente</Button></Empty></Card>;

  return (
    <div className="space-y-5">
      <div className="drap-module-heading flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="eyebrow text-drap-600">Empresa atual</p><h1 className="display-heading mt-2 text-4xl text-drap-950">Orçamentos</h1><p className="mt-2 text-sm text-drap-500">Versões, composições e preços padronizados por projeto.</p></div>{canEdit ? <Button onClick={() => setNewBudgetOpen(true)} disabled={!projects.length} className="rounded-md"><Plus />Novo orçamento</Button> : null}</div>

      <Tabs defaultValue="budgets">
        <TabsList className="rounded-md"><TabsTrigger value="budgets"><Calculator />Orçamentos</TabsTrigger><TabsTrigger value="library"><LibraryBig />Biblioteca <Badge variant="secondary">{library.length}</Badge></TabsTrigger><TabsTrigger value="sinapi"><FileSpreadsheet />Relatórios SINAPI</TabsTrigger></TabsList>
        <TabsContent value="sinapi" className="mt-5"><SinapiReferenceBrowser /></TabsContent>
        <TabsContent value="budgets" className="mt-5">
          {!budgets.length ? <Card><Empty className="min-h-80 border-0"><EmptyHeader><EmptyMedia variant="icon" className="bg-drap-50 text-drap-700"><Calculator /></EmptyMedia><EmptyTitle>Nenhum orçamento criado</EmptyTitle><EmptyDescription>{projects.length ? "Crie a primeira versão e adicione itens manualmente, pela biblioteca ou em lote." : "Cadastre um projeto ou obra antes de iniciar o orçamento."}</EmptyDescription></EmptyHeader>{canEdit && projects.length ? <Button onClick={() => setNewBudgetOpen(true)}><Plus />Criar orçamento</Button> : null}</Empty></Card> : <div className="grid gap-5 xl:grid-cols-[320px_minmax(0,1fr)]"><Card className="h-fit overflow-hidden"><CardHeader className="border-b bg-drap-50/70"><CardTitle className="text-base">Versões</CardTitle></CardHeader><CardContent className="p-2">{filteredBudgets.map((budget) => <button key={budget.id} onClick={() => setSelectedId(budget.id)} className={`flex w-full items-center gap-3 rounded-md p-3 text-left transition ${selectedId === budget.id ? "bg-drap-50 text-drap-950" : "hover:bg-drap-50"}`}><span className={`grid size-10 shrink-0 place-items-center rounded-md ${selectedId === budget.id ? "bg-drap-600 text-white" : "bg-drap-100 text-drap-600"}`}><BookCopy className="size-4" /></span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{budget.code} · v{budget.version}</span><span className="block truncate text-xs text-drap-500">{budget.projectName}</span></span><ChevronRight className="size-4 text-drap-500" /></button>)}</CardContent></Card>{selected ? <Card className="min-w-0 overflow-hidden">
            <CardHeader className="border-b bg-white">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>{selected.code} · versão {selected.version}</CardTitle>
                    <BudgetStatus status={selected.status} />
                    {podeComprar && selected.itemCount>0 && <Button asChild size="sm" variant="outline"><a href={`?module=purchases&budget=${selected.id}`}>Preparar compra</a></Button>}
                    <Button asChild size="sm" variant="outline"><a href={`/api/budgets/${selected.id}/report`} target="_blank" rel="noopener noreferrer">Proposta para imprimir</a></Button>
                    <Button size="sm" variant="outline" disabled={exporting} onClick={() => void exportExcel()}>{exporting ? <LoaderCircle className="animate-spin" /> : <Download />}Exportar Excel</Button>
                    {canEdit && <Button size="sm" variant="outline" disabled={saving} onClick={() => void copyVersion()}>Copiar para nova versão</Button>}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-drap-500">
                    <span>{selected.projectName} · BDI {porcento(selected.bdiPercent)}{selected.bdiBreakdown ? " (composto)" : ""} · margem {porcento(selected.marginPercent)}</span>
                    {canEdit ? <Button size="sm" variant="outline" disabled={!draft || saving} title={draft ? undefined : MOTIVO_TRAVADO} onClick={() => setBdiOpen(true)}><Percent />Editar BDI e margem</Button> : null}
                  </div>
                </div>
                {canEdit && draft ? <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setStageOpen(true)}><FolderPlus />Nova etapa</Button>
                  <Button variant="outline" onClick={() => setBulkOpen(true)}><FileSpreadsheet />Importar em lote</Button>
                  <Button variant="outline" onClick={() => setSinapiOpen(true)}><Search />SINAPI</Button>
                  <Button variant="outline" onClick={() => setGoinfraOpen(true)}><Search />GOINFRA</Button>
                  <Button onClick={() => setItemOpen(true)}><Plus />Adicionar item</Button>
                </div> : null}
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Summary label="Custo direto" value={reais(selected.directCostCents)} />
                <Summary label="Preço total" value={reais(selected.totalCents)} highlight />
                <Summary label="Preço sobre o custo" value={selected.directCostCents > 0 ? porcento(Math.round(((selected.totalCents - selected.directCostCents) / selected.directCostCents) * 10000) / 100) : "—"} />
                <Summary label="Itens / etapas" value={`${selected.itemCount} / ${loadedItemsId === selectedId && !itemsError ? stages.length : "—"}`} />
              </div>
              {canEdit && !draft ? <p className="mt-4 rounded-md border border-drap-200 bg-drap-50 p-3 text-sm text-drap-900">{MOTIVO_TRAVADO}</p> : null}
            </CardHeader>
            <CardContent className="p-0">
              <Tabs value={detailTab} onValueChange={(value) => setDetailTab(value as DetailTab)}>
                <div className="overflow-x-auto border-b px-5 py-3">
                  <TabsList className="rounded-md"><TabsTrigger value="itens">Itens</TabsTrigger><TabsTrigger value="abc">Curva ABC</TabsTrigger><TabsTrigger value="comparar">Comparar versões</TabsTrigger><TabsTrigger value="analise">Análise</TabsTrigger></TabsList>
                </div>
                <TabsContent value="itens">
                  {itemsLoading || loadedItemsId !== selectedId ? <div className="grid min-h-56 place-items-center"><LoaderCircle className="animate-spin text-drap-600" /></div>
                    : itemsError ? <div role="alert" className="p-6"><p>{itemsError}</p><Button className="mt-3" variant="outline" onClick={() => void loadItems(selected.id)}>Recarregar itens</Button></div>
                    : items.length ? <>
                      <ItensTabela items={items} canEdit={canEdit} draft={draft} busy={saving} highlightId={highlightId} onEdit={setEditing} onDelete={setRemoving} onMove={(item, direction) => void moveItem(item, direction)} onStage={(item, parentItemId) => void saveItem(item, { parentItemId })} />
                      {canEdit && ["draft", "sent"].includes(selected.status) ? <div className="flex flex-wrap justify-end gap-2 border-t bg-drap-50 px-5 py-4">{draft ? <Button variant="outline" disabled={saving} onClick={() => void updateStatus("sent")}><Send />Marcar como enviado</Button> : <><Button variant="outline" disabled={saving} onClick={() => void updateStatus("rejected")}>Registrar recusa</Button><Button disabled={saving} onClick={() => void updateStatus("approved")}><Check />Registrar aprovação</Button></>}</div> : null}
                    </> : <Empty className="min-h-64 border-0"><EmptyHeader><EmptyMedia variant="icon"><PackagePlus /></EmptyMedia><EmptyTitle>Versão sem itens</EmptyTitle><EmptyDescription>Adicione um item, use sua biblioteca ou cole uma planilha.</EmptyDescription></EmptyHeader>{canEdit && draft ? <Button onClick={() => setItemOpen(true)}><Plus />Adicionar primeiro item</Button> : null}</Empty>}
                </TabsContent>
                <TabsContent value="abc"><CurvaAbcPainel budget={selected} onIrParaItem={goToItem} /></TabsContent>
                <TabsContent value="comparar"><CompararPainel budget={selected} budgets={budgets} /></TabsContent>
                <TabsContent value="analise"><AnalisePainel budget={selected} onIrParaItem={goToItem} /></TabsContent>
              </Tabs>
            </CardContent>
          </Card> : null}</div>}
        </TabsContent>
        <TabsContent value="library" className="mt-5"><Card><CardHeader><div className="flex items-center justify-between gap-4"><div><CardTitle className="flex items-center gap-2 text-base"><LibraryBig className="size-5 text-drap-600" />Biblioteca da empresa</CardTitle><p className="mt-2 text-sm text-drap-500">Produtos e serviços reutilizáveis em novos orçamentos.</p></div>{canEdit ? <Button onClick={() => setLibraryOpen(true)}><Plus />Novo item</Button> : null}</div></CardHeader><CardContent>{filteredLibrary.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{filteredLibrary.map((item) => <div key={item.id} className="rounded-md border border-drap-200 p-4"><div className="flex items-start justify-between gap-3"><div><Badge variant="outline">{item.category}</Badge><p className="mt-3 font-semibold text-drap-900">{item.description}</p><p className="mt-1 text-xs text-drap-500">{item.code} · {item.unit}</p></div><p className="text-right text-sm font-semibold tabular-nums">{currency.format((item.defaultUnitPriceCents ?? item.unitCostCents) / 100)}</p></div>{canEdit && selected?.status === "draft" ? <Button variant="outline" size="sm" className="mt-4 w-full" disabled={saving} onClick={() => void addItems([{ code: item.code, description: item.description, unit: item.unit, quantity: 1, unitCostCents: item.unitCostCents, unitPriceCents: item.defaultUnitPriceCents, source: "library", sourceReference: item.id }]).catch(() => undefined)}><Plus />Usar no orçamento selecionado</Button> : null}</div>)}</div> : <Empty className="min-h-64 border-0"><EmptyHeader><EmptyMedia variant="icon"><LibraryBig /></EmptyMedia><EmptyTitle>Biblioteca vazia</EmptyTitle><EmptyDescription>Cadastre os itens usados pela empresa para padronizar descrições e preços.</EmptyDescription></EmptyHeader>{canEdit ? <Button onClick={() => setLibraryOpen(true)}><Plus />Cadastrar item</Button> : null}</Empty>}</CardContent></Card></TabsContent>
      </Tabs>

      <Dialog open={newBudgetOpen} onOpenChange={setNewBudgetOpen}><DialogContent><DialogHeader><DialogTitle>Novo orçamento</DialogTitle><DialogDescription>A versão é numerada automaticamente quando o código já existe.</DialogDescription></DialogHeader><form onSubmit={createBudget} className="space-y-4"><Field name="code" label="Código do orçamento" placeholder="ORC-001" required /><div><label htmlFor="orcamento-projeto" className="mb-1.5 block text-sm font-medium">Projeto ou obra</label><Select name="projectId" required><SelectTrigger id="orcamento-projeto"><SelectValue placeholder="Selecione" /></SelectTrigger><SelectContent>{projects.map((project) => <SelectItem key={project.id} value={project.id}>{project.code} · {project.name}</SelectItem>)}</SelectContent></Select></div><div className="grid grid-cols-2 gap-4"><Field name="bdiPercent" label="BDI (%)" type="number" defaultValue="0" step="0.01" /><Field name="marginPercent" label="Margem (%)" type="number" defaultValue="0" step="0.01" /></div><Button type="submit" disabled={saving} className="w-full">{saving ? <LoaderCircle className="animate-spin" /> : <Check />}Criar versão</Button></form></DialogContent></Dialog>
      <Dialog open={itemOpen} onOpenChange={setItemOpen}><DialogContent><DialogHeader><DialogTitle>Adicionar item</DialogTitle><DialogDescription>Se o preço ficar vazio, o sistema calcula custo + BDI + margem desta versão.</DialogDescription></DialogHeader><form onSubmit={addManual} className="space-y-4"><div className="grid grid-cols-[1fr_2fr] gap-4"><Field name="code" label="Código" /><Field name="description" label="Descrição" required /></div><div className="grid grid-cols-3 gap-4"><Field name="unit" label="Unidade" defaultValue="un" required /><Field name="quantity" label="Quantidade" type="number" defaultValue="1" step="0.0001" required /><Field name="category" label="Categoria" defaultValue="Geral" /></div><div className="grid grid-cols-2 gap-4"><Field name="unitCost" label="Custo unitário (R$)" placeholder="0,00" /><Field name="unitPrice" label="Preço unitário (R$)" placeholder="Automático" /></div><CamposDeClassificacao etapas={stages} prefixo="item-novo" /><label className="flex items-center gap-3 rounded-md border bg-drap-50 p-3 text-sm"><Checkbox checked={saveInLibrary} onCheckedChange={(value) => setSaveInLibrary(value === true)} />Salvar também na biblioteca da empresa</label><Button type="submit" disabled={saving} className="w-full">{saving ? <LoaderCircle className="animate-spin" /> : <Plus />}Adicionar</Button></form></DialogContent></Dialog>
      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}><DialogContent className="sm:max-w-2xl"><DialogHeader><DialogTitle>Importar itens em lote</DialogTitle><DialogDescription>Cole linhas separadas por ponto e vírgula ou tabulação: código; descrição; unidade; quantidade; custo; preço.</DialogDescription></DialogHeader><div className="space-y-4"><Input type="file" accept=".csv,text/csv,text/plain" onChange={(event) => { const file = event.target.files?.[0]; if (file) void file.text().then(setBulkText); }} /><Textarea value={bulkText} onChange={(event) => setBulkText(event.target.value)} rows={10} placeholder={"COD-01;Serviço ou produto;m²;10;25,50;39,90\nCOD-02;Outro item;un;2;100,00;150,00"} className="font-mono text-sm" /><div className="flex items-center justify-between rounded-md bg-drap-50 p-3 text-sm text-drap-900"><span>{bulkItems.length} item(ns) válido(s) identificado(s)</span><span>Limite: 200</span></div><Button onClick={() => void addItems(bulkItems).then(() => { setBulkOpen(false); setBulkText(""); }).catch(() => undefined)} disabled={saving || !bulkItems.length || bulkItems.length>200} className="w-full">{saving ? <LoaderCircle className="animate-spin" /> : <FileSpreadsheet />}Importar itens</Button></div></DialogContent></Dialog>
      <Dialog open={libraryOpen} onOpenChange={setLibraryOpen}><DialogContent><DialogHeader><DialogTitle>Novo item da biblioteca</DialogTitle><DialogDescription>Use códigos e descrições padronizados pela sua empresa.</DialogDescription></DialogHeader><form onSubmit={createLibraryItem} className="space-y-4"><div className="grid grid-cols-2 gap-4"><Field name="code" label="Código" required /><Field name="category" label="Categoria" defaultValue="Geral" required /></div><Field name="description" label="Descrição" required /><div className="grid grid-cols-3 gap-4"><Field name="unit" label="Unidade" defaultValue="un" required /><Field name="unitCost" label="Custo (R$)" /><Field name="unitPrice" label="Preço (R$)" /></div><Button type="submit" disabled={saving} className="w-full">{saving ? <LoaderCircle className="animate-spin" /> : <Check />}Salvar item</Button></form></DialogContent></Dialog>
      <Dialog open={sinapiOpen} onOpenChange={setSinapiOpen}><DialogContent className="sm:max-w-3xl"><DialogHeader><DialogTitle>Buscar na SINAPI</DialogTitle><DialogDescription>A consulta usa a referência oficial da CAIXA por UF, regime e competência. Goiás abre como padrão, mas todas as UFs ficam disponíveis; a referência usada é preservada no orçamento.</DialogDescription></DialogHeader><form onSubmit={searchSinapi} className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Código ou descrição<Input name="q" minLength={2} maxLength={160} required /></label><label className="text-sm">UF<NativeSelect name="uf" defaultValue={DEFAULT_SINAPI_UF}>{UFS.map((uf) => <option key={uf} value={uf}>{uf}</option>)}</NativeSelect></label><label className="text-sm">Competência (vazia = mais recente)<Input name="referenceMonth" type="month" /></label><label className="text-sm">Regime<NativeSelect name="regime" defaultValue="NaoDesonerado"><option value="NaoDesonerado">Não desonerado</option><option value="Desonerado">Desonerado</option></NativeSelect></label><Button type="submit" disabled={sinapiLoading}>{sinapiLoading ? <LoaderCircle className="animate-spin" /> : <Search />}Buscar</Button></form>{sinapiMessage ? <div className="rounded-md border border-drap-200 bg-drap-50 p-4 text-sm text-drap-900"><p className="flex items-center gap-2 font-medium"><CircleAlert className="size-4" />{sinapiMessage}</p><p className="mt-2 text-xs leading-5 text-drap-800">Nenhum preço demonstrativo será usado no lugar da base oficial.</p></div> : null}<div className="max-h-[45svh] space-y-2 overflow-y-auto">{sinapiItems.map((item) => <div key={item.sourceReference} className="flex flex-col gap-3 rounded-md border p-4 sm:flex-row sm:items-center"><span className="grid size-10 place-items-center rounded-md bg-drap-50 text-drap-700"><Sparkles className="size-4" /></span><div className="min-w-0 flex-1"><p className="font-medium">{item.description}</p><p className="text-xs text-drap-500">{item.code} · {item.unit} · {item.state} · {item.referenceMonth} · {regimeLabel(item.regime)}</p></div><p className="font-semibold tabular-nums">{currency.format(item.unitCostCents / 100)}</p><Button size="sm" disabled={saving} onClick={() => void addItems([{ code: item.code, description: item.description, unit: item.unit, quantity: 1, unitCostCents: item.unitCostCents, unitPriceCents: null, source: "sinapi", sourceReference: item.sourceReference }]).catch(() => undefined)}><Plus />Adicionar</Button></div>)}</div></DialogContent></Dialog>
      <Dialog open={goinfraOpen} onOpenChange={setGoinfraOpen}><DialogContent className="sm:max-w-3xl"><DialogHeader><DialogTitle>Buscar na GOINFRA</DialogTitle><DialogDescription>A consulta usa as tabelas oficiais da GOINFRA importadas na plataforma. A referência usada fica gravada no item.</DialogDescription></DialogHeader><form onSubmit={searchGoinfra} className="flex flex-col gap-3 sm:flex-row sm:items-end"><label className="flex-1 text-sm">Código ou descrição<Input name="q" minLength={2} maxLength={120} required /></label><Button type="submit" disabled={goinfraLoading}>{goinfraLoading ? <LoaderCircle className="animate-spin" /> : <Search />}Buscar</Button></form>{goinfraMessage ? <div className="rounded-md border border-drap-200 bg-drap-50 p-4 text-sm text-drap-900"><p className="flex items-center gap-2 font-medium"><CircleAlert className="size-4" />{goinfraMessage}</p><p className="mt-2 text-xs leading-5 text-drap-800">Nenhum preço demonstrativo será usado no lugar da tabela oficial.</p></div> : null}<div className="max-h-[45svh] space-y-2 overflow-y-auto">{goinfraItems.map((item) => <div key={item.sourceReference} className="flex flex-col gap-3 rounded-md border p-4 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><p className="font-medium">{item.description}</p><p className="text-xs text-drap-500">{item.code} · {item.unit} · {item.label}</p></div><p className="font-semibold tabular-nums">{currency.format(item.unitCostCents / 100)}</p><Button size="sm" disabled={saving} onClick={() => void addItems([{ code: item.code, description: item.description, unit: item.unit, quantity: 1, unitCostCents: item.unitCostCents, unitPriceCents: null, source: "goinfra", sourceReference: item.sourceReference }]).catch(() => undefined)}><Plus />Adicionar</Button></div>)}</div></DialogContent></Dialog>
      <Dialog open={stageOpen} onOpenChange={setStageOpen}><DialogContent><DialogHeader><DialogTitle>Nova etapa</DialogTitle><DialogDescription>A etapa agrupa itens e mostra o subtotal. Depois, escolha a etapa de cada item na tabela.</DialogDescription></DialogHeader><form onSubmit={createStage} className="space-y-4"><Field name="description" label="Nome da etapa" placeholder="Fundação" required /><Button type="submit" disabled={saving} className="w-full">{saving ? <LoaderCircle className="animate-spin" /> : <FolderPlus />}Criar etapa</Button></form></DialogContent></Dialog>
      {selected ? <ItemDialog item={editing} budget={selected} etapas={stages} saving={saving} onClose={() => setEditing(null)} onSave={(item, changes) => void saveItem(item, changes)} /> : null}
      {selected && bdiOpen ? <BdiDialog key={selected.id} budget={selected} saving={saving} onClose={() => setBdiOpen(false)} onSave={(changes) => void saveBdi(changes)} /> : null}
      <AlertDialog open={removing !== null} onOpenChange={(open) => { if (!open) setRemoving(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{removing && ehEtapa(removing) ? "Excluir etapa?" : "Excluir item?"}</AlertDialogTitle><AlertDialogDescription>{removing && ehEtapa(removing) ? `"${removing.description}" será excluída. Os itens dela continuam no orçamento, sem etapa.` : `"${removing?.description ?? ""}" sai do orçamento e o total é recalculado.`}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={saving}>Cancelar</AlertDialogCancel><AlertDialogAction disabled={saving} onClick={(event) => { event.preventDefault(); if (removing) void removeItem(removing); }}>Excluir</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </div>
  );
}

function Summary({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return <div className={`rounded-md border p-4 ${highlight ? "border-drap-200 bg-drap-50" : "border-drap-200 bg-drap-50"}`}><p className="text-xs font-medium text-drap-500">{label}</p><p className={`metric-number mt-2 text-xl font-semibold ${highlight ? "text-drap-900" : "text-drap-900"}`}>{value}</p></div>;
}

function Field({ name, label, type = "text", placeholder, required, defaultValue, step }: { name: string; label: string; type?: string; placeholder?: string; required?: boolean; defaultValue?: string; step?: string }) {
  return <div><label htmlFor={`budget-${name}`} className="mb-1.5 block text-sm font-medium">{label}</label><Input id={`budget-${name}`} name={name} type={type} placeholder={placeholder} required={required} defaultValue={defaultValue} step={step} min={type === "number" ? "0" : undefined} /></div>;
}
