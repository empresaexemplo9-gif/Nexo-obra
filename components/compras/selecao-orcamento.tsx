"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { numeroDoPedido } from "@/lib/compras";
import { unidadePiso, type OrigemPiso } from "@/lib/levantamento";
import { OpcoesProduto } from "./opcoes-produto";
import { type ProdutoResumido, dinheiro, numero } from "./comum";

export type ItemBase = {
  id: string;
  kind: string;
  costType: string;
  parentItemId: string | null;
  quantity: number;
  unit: string;
  unitCostCents: number;
  productId?: string;
  description: string;
  takeoff?: OrigemPiso;
};
export type EscolhaLinha = ItemBase & {
  selected: boolean;
  link: string;
  stage: string;
  ordered?: number;
  coverage?: string;
};
export function prepararLinhas(
  items: ItemBase[],
  ordered: Record<string, number>,
  products: ProdutoResumido[],
): EscolhaLinha[] {
  const groups = new Map(items.filter((i) => i.kind === "group").map((i) => [i.id, i.description]));
  return items
    .filter((i) => i.kind === "item")
    .map((row) => {
      const label =
        row.takeoff && !row.takeoff.labor && !row.takeoff.edited
          ? "Piso " + row.takeoff.floor + (row.takeoff.coverage ? ` · ${row.takeoff.coverage} m²/cx` : "")
          : row.description;
      const matches = products.filter(
        (p) => p.name.toLowerCase() === label.toLowerCase() && p.unit.toLowerCase() === row.unit.toLowerCase(),
      );
      const defaultId =
        row.costType !== "material"
          ? null
          : (products.find((p) => p.id === row.productId)?.id ?? (matches.length === 1 ? matches[0].id : null));
      return {
        ...row,
        stage: groups.get(row.parentItemId ?? "") ?? "Sem etapa",
        link: defaultId ?? (row.costType === "material" ? "novo" : ""),
        selected: row.costType === "material" && row.quantity > 0 && !ordered[row.id],
        ordered: ordered[row.id],
      };
    });
}
export function dadosSelecao(rows: EscolhaLinha[]) {
  return rows
    .filter((r) => r.selected)
    .map((r) => ({
      itemId: r.id,
      productId: r.link && r.link !== "novo" ? r.link : null,
      createProduct: r.link === "novo",
      quantity: r.quantity,
      unit: r.unit,
      description: r.description,
      costCents: r.unitCostCents,
      coverage: r.coverage ? Number(r.coverage.replace(",", ".")) : undefined,
    }));
}
export function SelecaoOrcamento({
  rows,
  setRows,
  products,
}: {
  rows: EscolhaLinha[];
  setRows: (r: EscolhaLinha[]) => void;
  products: ProdutoResumido[];
}) {
  const [stage, setStage] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const filtered = rows.filter((r) => (!stage || r.stage === stage) && (!filter || r.costType === filter));
  const count = rows.filter((r) => r.selected).length;
  function mark(all: boolean) {
    const ids = new Set(filtered.map((r) => r.id));
    setRows(rows.map((r) => (ids.has(r.id) ? { ...r, selected: all && r.quantity > 0 && !r.ordered } : r)));
  }
  function change(id: string, patch: Partial<EscolhaLinha>) {
    setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }
  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm">
      <p className="font-semibold">
        {count} de {rows.length} itens · {rows.length - count} fora da compra · {Math.ceil(count / 200)} pedido(s)
      </p>
      <p className="text-xs text-drap-600">
        Os materiais disponíveis vêm marcados. Confira os vínculos. “Cadastrar” cria um produto para entrada no estoque.
        Linhas sem estoque só podem ser usadas para serviços e outros custos.
      </p>
      <div className="flex flex-wrap gap-2">
        <NativeSelect
          aria-label="Filtrar etapa"
          value={stage}
          onChange={(e) => {
            setStage(e.target.value);
            setPage(0);
          }}
        >
          <option value="">Todas as etapas</option>
          {[...new Set(rows.map((r) => r.stage))].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Tipo de custo"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(0);
          }}
        >
          <option value="">Todos os tipos</option>
          {[...new Set(rows.map((r) => r.costType))].map((s) => (
            <option key={s} value={s}>
              {s.replaceAll("_", " ")}
            </option>
          ))}
        </NativeSelect>
        <Button type="button" variant="outline" size="sm" onClick={() => mark(true)}>
          Marcar filtro
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => mark(false)}>
          Desmarcar filtro
        </Button>
      </div>
      {filtered.slice(page * 15, page * 15 + 15).map((r) => {
        const p = products.find((x) => x.id === r.link);
        const convert = p && unidadePiso(p.unit) === "cx" && unidadePiso(r.unit) === "m²";
        return (
          <div className="grid min-w-0 gap-2 border-t pt-2 sm:grid-cols-2" key={r.id}>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={r.selected}
                disabled={!!r.ordered || !(r.quantity > 0)}
                onChange={(e) => change(r.id, { selected: e.target.checked })}
              />
              <span className="min-w-0 break-words">
                {r.description}
                <small className="block text-drap-600">
                  {r.stage} · {r.costType.replaceAll("_", " ")} · {numero(r.quantity)} {r.unit} ·{" "}
                  {dinheiro(r.unitCostCents)}/{r.unit}
                </small>
              </span>
            </label>
            {r.ordered ? (
              <p>Já incluído em {numeroDoPedido(r.ordered)}</p>
            ) : r.selected ? (
              <div className="min-w-0 space-y-1">
                <OpcoesProduto
                  label={`Produto de ${r.description}`}
                  selected={r.link}
                  onChange={(id) => change(r.id, { link: id, coverage: undefined })}
                  products={products.filter(
                    (v) =>
                      v.unit.toLowerCase() === r.unit.toLowerCase() ||
                      (unidadePiso(r.unit) &&
                        unidadePiso(v.unit) &&
                        (unidadePiso(r.unit) === "m²" || unidadePiso(v.unit) === "cx")),
                  )}
                >
                  {r.costType !== "material" && <option value="">Sem entrada em estoque</option>}
                  <option value="novo">Cadastrar em {r.unit}</option>
                </OpcoesProduto>
                {convert && (
                  <label>
                    Cobertura em m²/caixa
                    <Input
                      inputMode="decimal"
                      required
                      value={r.coverage ?? ""}
                      onChange={(e) => change(r.id, { coverage: e.target.value })}
                    />
                    {Number(r.coverage?.replace(",", ".")) > 0 && (
                      <small>
                        {Math.ceil(
                          Math.round(r.quantity * 10000) / Math.round(Number(r.coverage?.replace(",", ".")) * 10000),
                        )}{" "}
                        caixas
                      </small>
                    )}
                  </label>
                )}
              </div>
            ) : null}
          </div>
        );
      })}
      {filtered.length > 15 && (
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" type="button" disabled={!page} onClick={() => setPage(page - 1)}>
            Anterior
          </Button>
          Página {page + 1} de {Math.ceil(filtered.length / 15)}
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={(page + 1) * 15 >= filtered.length}
            onClick={() => setPage(page + 1)}
          >
            Próxima
          </Button>
        </div>
      )}
      <label className="flex items-start gap-2">
        <input type="checkbox" required key={JSON.stringify(dadosSelecao(rows))} />
        Conferi a seleção, as unidades e os novos cadastros. Dividir em lotes de até 200 itens.
      </label>
    </div>
  );
}
