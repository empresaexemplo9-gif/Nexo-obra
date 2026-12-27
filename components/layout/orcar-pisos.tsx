"use client";

import { useState } from "react";
import { OpcoesProduto } from "@/components/compras/opcoes-produto";
import { Calculator } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, dinheiro, lerCentavos, mensagem, type ProdutoResumido } from "@/components/compras/comum";
import { levantarPiso, numPiso, unidadePiso, type OrigemPiso } from "@/lib/levantamento";
import { type Comodo } from "@/lib/layout";

type Orc = { id: string; projectId: string; code: string; version: number; status: string };
type Original = {
  id: string;
  quantity: number;
  unit: string;
  unitCostCents: number;
  unitPriceCents: number;
  takeoff: OrigemPiso;
};
type Linha = {
  room: Comodo;
  selected: boolean;
  loss: string;
  deduction: string;
  coverage: string;
  price: string;
  labor: string;
  productId: string;
  original?: Original;
  originalLabor?: Original;
};
type Props = {
  id: string;
  projectId: string;
  revision: number;
  rooms: Comodo[];
  dirty: boolean;
  productsAllowed: boolean;
  canBuy: boolean;
  selectedId?: string;
};
const num = (v: string) => (v.trim() ? Number(v.replace(",", ".")) : NaN);

export function OrcarPisos(props: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [products, setProducts] = useState<ProdutoResumido[]>([]);
  const [budgets, setBudgets] = useState<Orc[]>([]);
  const [target, setTarget] = useState("");
  const [code, setCode] = useState("");
  const [rows, setRows] = useState<Linha[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [done, setDone] = useState<{ budgetId: string; code: string; version: number; count: number } | null>(null);
  const url = (id: string) => `?module=budgets&budget=${encodeURIComponent(id)}`;

  function fill(items: Original[], catalog = products) {
    setConfirmed(false);
    setRows(
      props.rooms.map((room) => {
        const original = items.find(
          (i) => i.takeoff?.layoutId === props.id && i.takeoff.roomId === room.id && !i.takeoff.labor,
        );
        const originalLabor = items.find(
          (i) => i.takeoff?.layoutId === props.id && i.takeoff.roomId === room.id && i.takeoff.labor,
        );
        const old = original?.takeoff;
        const currentCost = catalog.find((p) => p.id === old?.productId)?.referenceCostCents ?? original?.unitCostCents;
        return {
          room,
          original,
          originalLabor,
          labor: originalLabor ? (originalLabor.unitCostCents / 100).toFixed(2).replace(".", ",") : "",
          selected: props.selectedId === room.id,
          loss: String(old?.loss ?? 0),
          deduction: String(old?.deduction ?? 0),
          productId: old?.productId ?? "",
          coverage: old?.coverage ? String(old.coverage) : "",
          price: currentCost != null ? (currentCost / 100).toFixed(2).replace(".", ",") : "",
        };
      }),
    );
  }

  async function start() {
    if (props.dirty || !props.projectId) {
      toast.info("Escolha o projeto e salve o layout antes de orçar.");
      return;
    }
    if (!props.rooms.length) {
      toast.info("Desenhe pelo menos um cômodo para levantar pisos.");
      return;
    }
    setBusy(true);
    try {
      const [list, stock] = await Promise.all([
        api<{ budgets: Orc[] }>(`/api/budgets?projectId=${encodeURIComponent(props.projectId)}`),
        props.productsAllowed
          ? api<{ products: ProdutoResumido[] }>("/api/compras/produtos?selecao=1")
          : { products: [] },
      ]);
      setProducts(stock.products.filter((p) => unidadePiso(p.unit)));
      setBudgets(list.budgets.filter((b) => b.projectId === props.projectId));
      setTarget("");
      setDone(null);
      setCode("");
      fill([], stock.products);
      setOpen(true);
    } catch (e) {
      toast.error(mensagem(e, "Não foi possível abrir o levantamento."));
    } finally {
      setBusy(false);
    }
  }
  async function selectBudget(id: string) {
    setBusy(true);
    try {
      const active = budgets.find((b) => b.id === id);
      if (active && active.status !== "draft") {
        if (!window.confirm("A versão enviada será preservada. Criar agora uma cópia completa em rascunho?")) return;
        const { budget } = await api<{ budget: Orc }>(`/api/budgets/${id}/copy`, { method: "POST" });
        setBudgets((all) => [budget, ...all]);
        id = budget.id;
        toast.success(`Rascunho ${budget.code} v${budget.version} criado.`);
      }
      fill(id ? (await api<{ items: Original[] }>(`/api/budgets/${id}/items`)).items : []);
      setTarget(id);
    } catch (e) {
      toast.error(mensagem(e, "Falha ao abrir orçamento."));
    } finally {
      setBusy(false);
    }
  }
  function change(i: number, values: Partial<Linha>) {
    setRows((all) => all.map((r, j) => (j === i ? { ...r, ...values } : r)));
    setConfirmed(false);
  }
  const list = rows.map((row) => {
    const product = products.find((p) => p.id === row.productId);
    const choice = {
      roomId: row.room.id,
      loss: num(row.loss),
      deduction: num(row.deduction),
      coverage: row.coverage.trim() ? num(row.coverage) : null,
      costCents: lerCentavos(row.price, null) ?? NaN,
      productId: row.productId || null,
    };
    const calc = levantarPiso(row.room, choice);
    const laborCost = lerCentavos(row.labor, null);
    const laborTotal = laborCost === null ? 0 : Math.round(calc.net * laborCost);
    const ready =
      (laborCost !== null || (!row.labor.trim() && !row.originalLabor)) &&
      calc.valid &&
      (!row.productId || Boolean(product && unidadePiso(product.unit) === calc.unit));
    return { row, choice, calc, ready, laborCost, laborTotal };
  });
  const chosen = list.filter((x) => x.row.selected);
  const valid = chosen.length > 0 && chosen.every((x) => x.ready);
  async function save() {
    if (!valid || !confirmed || busy) return;
    setBusy(true);
    try {
      const prior = (o?: Original) =>
        o
          ? {
              id: o.id,
              quantity: o.quantity,
              unitCostCents: o.unitCostCents,
              unitPriceCents: o.unitPriceCents,
              revision: o.takeoff.revision,
            }
          : null;
      const rooms = chosen.map(({ row, choice, laborCost }) => ({
        ...choice,
        previous: prior(row.original),
        labor: laborCost === null ? null : { costCents: laborCost, previous: prior(row.originalLabor) },
      }));
      const result = await api<NonNullable<typeof done>>(`/api/layouts/${props.id}/orcamento`, {
        method: "POST",
        body: JSON.stringify({ rooms, revision: props.revision, budgetId: target || null, code, confirmed: true }),
      });
      setDone(result);
    } catch (e) {
      toast.error(mensagem(e, "Não foi possível gravar."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => void start()} disabled={busy}>
        <Calculator />
        Orçar pisos
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!busy) setOpen(v);
        }}
      >
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Do layout ao orçamento</DialogTitle>
            <DialogDescription>
              Revisão {props.revision} · Confira o piso de cada ambiente. Sem cobertura, o cálculo usa m². Com
              cobertura, arredonda para caixas inteiras.
            </DialogDescription>
          </DialogHeader>
          {done ? (
            <div className="space-y-4">
              <p role="status">
                Rascunho {done.code} v{done.version} salvo com {done.count} ambiente(s) atualizado(s).
              </p>
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <a href={url(done.budgetId)}>Abrir orçamento</a>
                </Button>
                {props.canBuy && (
                  <Button asChild variant="outline">
                    <a href={`?module=purchases&budget=${done.budgetId}`}>Revisar compra</a>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">
              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  Orçamento desta obra
                  <NativeSelect className="w-full" value={target} onChange={(e) => void selectBudget(e.target.value)}>
                    <option value="">Novo rascunho</option>
                    {budgets.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} v{b.version} · {b.status === "draft" ? "atualizar" : "criar cópia"}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                {!target && (
                  <label>
                    Código do novo orçamento
                    <Input
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      maxLength={40}
                      placeholder="Ex. PISOS-01"
                    />
                  </label>
                )}
              </div>
              <div className="flex gap-3">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setRows(rows.map((r) => ({ ...r, selected: true })));
                    setConfirmed(false);
                  }}
                >
                  Selecionar todos
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setRows(rows.map((r) => ({ ...r, selected: false })));
                    setConfirmed(false);
                  }}
                >
                  Limpar seleção
                </Button>
              </div>
              {list.map(({ row: r, calc: a, ready, laborCost, laborTotal }, i) => (
                <section key={r.room.id} className="space-y-3 rounded-lg border border-drap-200 p-3">
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={r.selected}
                      onChange={(e) => change(i, { selected: e.target.checked })}
                    />
                    {a.name} · {a.floor} · {numPiso(a.area)} m²
                  </label>
                  {r.selected && (
                    <>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          Material
                          <OpcoesProduto
                            products={products}
                            label={`Material de ${a.name}`}
                            selected={r.productId}
                            onChange={(id) => {
                              const p = products.find((p) => p.id === id);
                              change(i, {
                                productId: id,
                                price:
                                  p?.referenceCostCents != null
                                    ? (p.referenceCostCents / 100).toFixed(2).replace(".", ",")
                                    : "",
                                coverage: "",
                              });
                            }}
                          >
                            <option value="">Preço informado</option>
                            {r.productId && !products.some((p) => p.id === r.productId) && (
                              <option value={r.productId}>Rever produto indisponível</option>
                            )}
                          </OpcoesProduto>
                        </div>
                        <label>
                          Custo por {a.unit} (R$)
                          <Input
                            inputMode="decimal"
                            value={r.price}
                            placeholder="0,00"
                            readOnly={products.find((p) => p.id === r.productId)?.referenceCostCents != null}
                            onChange={(e) => change(i, { price: e.target.value })}
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <label>
                          Descontar (m²)
                          <Input
                            inputMode="decimal"
                            value={r.deduction}
                            onChange={(e) => change(i, { deduction: e.target.value })}
                          />
                        </label>
                        <label>
                          Perda (%)
                          <Input
                            inputMode="decimal"
                            value={r.loss}
                            onChange={(e) => change(i, { loss: e.target.value })}
                          />
                        </label>
                        <label>
                          Cobertura (m²/cx)
                          <Input
                            inputMode="decimal"
                            value={r.coverage}
                            placeholder="Sem caixa"
                            onChange={(e) => change(i, { coverage: e.target.value })}
                          />
                        </label>
                      </div>
                      <label className="block">
                        Assentamento por m² útil (R$){!r.originalLabor && " · opcional"}
                        <Input
                          inputMode="decimal"
                          placeholder={r.originalLabor ? "Informe o custo da mão de obra" : "Sem mão de obra"}
                          value={r.labor}
                          onChange={(e) => change(i, { labor: e.target.value })}
                        />
                      </label>
                      {laborCost !== null && (
                        <p>
                          Instalação em linha separada · {numPiso(a.net)} m² sem perdas · {dinheiro(laborTotal)}
                        </p>
                      )}
                      {r.original && (
                        <p className="text-xs text-drap-600">
                          Antes · rev. {r.original.takeoff.revision} · {numPiso(r.original.quantity)} {r.original.unit}{" "}
                          · custo {dinheiro(Math.round(r.original.unitCostCents * r.original.quantity))}. A atualização
                          recalcula o preço de venda pelo BDI e margem.
                        </p>
                      )}
                      <p className="rounded-md bg-drap-50 p-2 text-drap-900">
                        {ready
                          ? `${numPiso(a.net)} m² úteis · ${numPiso(a.material)} m² com perda · ${numPiso(a.quantity)} ${a.unit} · ${dinheiro(a.totalCents)}`
                          : "Confira custo, área e unidade. Produto por caixa exige cobertura."}
                      </p>
                    </>
                  )}
                </section>
              ))}
              <div className="space-y-3 rounded-lg bg-drap-50 p-3">
                <p className="font-semibold">
                  {chosen.length} de {rows.length} ambientes · Custo direto{" "}
                  {valid ? dinheiro(chosen.reduce((sum, x) => sum + x.calc.totalCents + x.laborTotal, 0)) : "—"}
                </p>
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                  Conferi áreas, preços e se a perda já está incluída no material. Atualizar somente os ambientes
                  marcados e preservar os demais.
                </label>
                <Button
                  disabled={!valid || !confirmed || (!target && code.trim().length < 2)}
                  onClick={() => void save()}
                >
                  {busy ? "Salvando…" : "Gravar no rascunho"}
                </Button>
              </div>
            </fieldset>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
