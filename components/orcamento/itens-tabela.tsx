"use client";

import { ArrowDown, ArrowUp, FolderOpen, Pencil, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ROTULO_TIPO_DE_CUSTO } from "@/lib/orcamento-analise";

import { ehEtapa, etapasDe, MOTIVO_TRAVADO, quantidade, reais, type BudgetItem } from "./comum";

const regimeLabel = (value: string) => value === "Desonerado" ? "Desonerado" : "Não desonerado";

function sinapiReferenceLabel(reference?: string | null) {
  if (!reference) return null;
  const parts = reference.split(":");
  const offset = parts[0] === "ORCAMENTADOR" && parts[1] === "SINAPI" ? 2 : parts[0] === "SINAPI" ? 1 : -1;
  if (offset < 0 || !parts[offset] || !parts[offset + 1] || !parts[offset + 2]) return null;
  return `${parts[offset]} · ${parts[offset + 1]} · ${regimeLabel(parts[offset + 2])}`;
}

function origem(item: BudgetItem) {
  if (item.source === "sinapi") { const reference = sinapiReferenceLabel(item.sourceReference); return `SINAPI${reference ? ` · ${reference}` : ""}`; }
  if (item.source === "goinfra") return "GOINFRA";
  return item.source === "library" ? "Biblioteca" : "Manual";
}

/** Linhas que disputam posição com `item`: as do nível de cima ou as da mesma etapa. */
export function irmaos(items: readonly BudgetItem[], item: BudgetItem) {
  const pai = ehEtapa(item) ? null : item.parentItemId ?? null;
  return items.filter((outro) => (ehEtapa(outro) ? null : outro.parentItemId ?? null) === pai);
}

/** Ordem completa das linhas depois de trocar `item` com o vizinho de cima ou de baixo. */
export function ordemAposMover(items: readonly BudgetItem[], item: BudgetItem, direcao: -1 | 1): string[] | null {
  const nivel = irmaos(items, item);
  const posicao = nivel.findIndex((outro) => outro.id === item.id), vizinho = nivel[posicao + direcao];
  if (posicao < 0 || !vizinho) return null;
  const topo = items.filter((outro) => ehEtapa(outro) || !outro.parentItemId);
  const filhos = (etapaId: string) => items.filter((outro) => !ehEtapa(outro) && outro.parentItemId === etapaId);
  const trocar = (lista: BudgetItem[]) => lista.map((outro) => outro.id === item.id ? vizinho : outro.id === vizinho.id ? item : outro);
  const noTopo = topo.some((outro) => outro.id === item.id);
  return (noTopo ? trocar(topo) : topo).flatMap((linha) => [linha.id, ...(ehEtapa(linha) ? (noTopo ? filhos(linha.id) : trocar(filhos(linha.id))).map((filho) => filho.id) : [])]);
}

type Props = {
  items: BudgetItem[];
  /** Quem vê a tela pode editar orçamentos. */
  canEdit: boolean;
  /** A versão é rascunho. Fora dele os controles aparecem desabilitados, com o motivo. */
  draft: boolean;
  busy: boolean;
  highlightId: string | null;
  onEdit: (item: BudgetItem) => void;
  onDelete: (item: BudgetItem) => void;
  onMove: (item: BudgetItem, direcao: -1 | 1) => void;
  onStage: (item: BudgetItem, parentItemId: string | null) => void;
};

export function ItensTabela({ items, canEdit, draft, busy, highlightId, onEdit, onDelete, onMove, onStage }: Props) {
  const etapas = etapasDe(items);
  const total = items.reduce((sum, item) => sum + (ehEtapa(item) ? 0 : item.totalCents), 0);
  const off = busy || !draft;
  const motivo = draft ? undefined : MOTIVO_TRAVADO;
  const colunas = 7 + (canEdit && etapas.length ? 1 : 0) + (canEdit ? 1 : 0);

  return (
    <Table className="min-w-[880px]">
      <TableHeader>
        <TableRow className="bg-drap-50">
          <TableHead className="pl-5">Item</TableHead>
          <TableHead>Tipo</TableHead>
          <TableHead>Un.</TableHead>
          <TableHead className="text-right">Qtd.</TableHead>
          <TableHead className="text-right">Custo un.</TableHead>
          <TableHead className="text-right">Preço un.</TableHead>
          <TableHead className="text-right">Total</TableHead>
          {canEdit && etapas.length ? <TableHead>Etapa</TableHead> : null}
          {canEdit ? <TableHead className="pr-5 text-right">Ações</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => {
          const nivel = irmaos(items, item), posicao = nivel.findIndex((outro) => outro.id === item.id);
          const destaque = highlightId === item.id ? "bg-drap-mist" : "";
          const acoes = canEdit ? (
            <TableCell className="pr-5">
              <div className="flex justify-end gap-1">
                <Button size="icon-sm" variant="ghost" aria-label={`Subir ${item.description}`} title={motivo ?? "Subir"} disabled={off || posicao <= 0} onClick={() => onMove(item, -1)}><ArrowUp /></Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Descer ${item.description}`} title={motivo ?? "Descer"} disabled={off || posicao >= nivel.length - 1} onClick={() => onMove(item, 1)}><ArrowDown /></Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Editar ${item.description}`} title={motivo ?? "Editar"} disabled={off} onClick={() => onEdit(item)}><Pencil /></Button>
                <Button size="icon-sm" variant="ghost" aria-label={`Excluir ${item.description}`} title={motivo ?? "Excluir"} disabled={off} onClick={() => onDelete(item)}><Trash2 /></Button>
              </div>
            </TableCell>
          ) : null;

          if (ehEtapa(item)) {
            return (
              <TableRow key={item.id} id={`orcamento-item-${item.id}`} tabIndex={-1} className={`bg-drap-50/70 font-semibold ${destaque}`}>
                <TableCell className="pl-5" colSpan={6}>
                  <span className="flex items-center gap-2 text-drap-950"><FolderOpen className="size-4 shrink-0 text-drap-600" />{item.description}<span className="text-xs font-normal text-drap-500">{item.itemCount ?? 0} {item.itemCount === 1 ? "item" : "itens"}</span></span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{reais(item.subtotalCents ?? 0)}</TableCell>
                {canEdit && etapas.length ? <TableCell /> : null}
                {acoes}
              </TableRow>
            );
          }
          return (
            <TableRow key={item.id} id={`orcamento-item-${item.id}`} tabIndex={-1} className={destaque}>
              <TableCell className={item.parentItemId ? "pl-11" : "pl-5"}>
                <p className="font-medium text-drap-900">{item.description}</p>
                <p className="text-xs text-drap-500">{item.code || "Sem código"} · {origem(item)}</p>
                {item.calcMemory ? <p className="mt-1 text-xs text-drap-600">Memória: {item.calcMemory}</p> : null}
              </TableCell>
              <TableCell className="text-sm text-drap-700">{ROTULO_TIPO_DE_CUSTO[item.costType ?? "servico"]}</TableCell>
              <TableCell>{item.unit}</TableCell>
              <TableCell className="text-right tabular-nums">{quantidade(item.quantity)}</TableCell>
              <TableCell className="text-right tabular-nums">{reais(item.unitCostCents)}</TableCell>
              <TableCell className="text-right tabular-nums">{reais(item.unitPriceCents)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{reais(item.totalCents)}</TableCell>
              {canEdit && etapas.length ? (
                <TableCell>
                  <NativeSelect size="sm" aria-label={`Etapa de ${item.description}`} title={motivo} disabled={off} value={item.parentItemId ?? ""} onChange={(event) => onStage(item, event.target.value || null)} className="max-w-44">
                    <option value="">Sem etapa</option>
                    {etapas.map((etapa) => <option key={etapa.id} value={etapa.id}>{etapa.description}</option>)}
                  </NativeSelect>
                </TableCell>
              ) : null}
              {acoes}
            </TableRow>
          );
        })}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell className="pl-5 font-semibold" colSpan={6}>Total</TableCell>
          <TableCell className="text-right font-semibold tabular-nums">{reais(total)}</TableCell>
          {colunas > 7 ? <TableCell colSpan={colunas - 7} /> : null}
        </TableRow>
      </TableFooter>
    </Table>
  );
}
