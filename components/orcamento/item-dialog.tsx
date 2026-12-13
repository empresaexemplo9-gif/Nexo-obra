"use client";

import type { FormEvent } from "react";
import { Check, LoaderCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ROTULO_TIPO_DE_CUSTO, TIPOS_DE_CUSTO } from "@/lib/orcamento-analise";

import { ehEtapa, inputNumber, moneyToCents, valorParaCampo, type Budget, type BudgetItem } from "./comum";

const rotulo = "mb-1.5 block text-sm font-medium";

/** Campos de tipo de custo, etapa e memória — os mesmos ao incluir e ao editar um item. */
export function CamposDeClassificacao({ etapas, item, prefixo }: { etapas: BudgetItem[]; item?: BudgetItem | null; prefixo: string }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label htmlFor={`${prefixo}-tipo`} className={rotulo}>Tipo de custo</label><NativeSelect id={`${prefixo}-tipo`} name="costType" defaultValue={item?.costType ?? "servico"} className="w-full">{TIPOS_DE_CUSTO.map((tipo) => <option key={tipo} value={tipo}>{ROTULO_TIPO_DE_CUSTO[tipo]}</option>)}</NativeSelect></div>
        <div><label htmlFor={`${prefixo}-etapa`} className={rotulo}>Etapa</label><NativeSelect id={`${prefixo}-etapa`} name="parentItemId" defaultValue={item?.parentItemId ?? ""} className="w-full"><option value="">Sem etapa</option>{etapas.map((etapa) => <option key={etapa.id} value={etapa.id}>{etapa.description}</option>)}</NativeSelect></div>
      </div>
      <div><label htmlFor={`${prefixo}-memoria`} className={rotulo}>Memória de cálculo</label><Textarea id={`${prefixo}-memoria`} name="calcMemory" rows={2} maxLength={2000} defaultValue={item?.calcMemory ?? ""} placeholder="2 × (3,50 + 4,20) × 2,80" /></div>
    </>
  );
}

type Props = {
  item: BudgetItem | null;
  budget: Budget;
  etapas: BudgetItem[];
  saving: boolean;
  onClose: () => void;
  onSave: (item: BudgetItem, changes: Record<string, unknown>) => void;
};

export function ItemDialog({ item, budget, etapas, saving, onClose, onSave }: Props) {
  const etapa = item ? ehEtapa(item) : false;
  // Preço igual a custo × (1 + BDI) × (1 + margem) é o automático: o campo abre vazio e
  // continua acompanhando o custo. Só para exibir — quem calcula e grava é o servidor.
  const automatico = item ? Math.round(item.unitCostCents * (1 + budget.bdiPercent / 100) * (1 + budget.marginPercent / 100)) === item.unitPriceCents : true;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item || saving) return;
    const data = new FormData(event.currentTarget);
    if (etapa) { onSave(item, { description: String(data.get("description") ?? "") }); return; }
    const preco = String(data.get("unitPrice") ?? "").trim();
    onSave(item, {
      code: String(data.get("code") ?? "").trim() || null, description: String(data.get("description") ?? ""), unit: String(data.get("unit") ?? "un"),
      quantity: inputNumber(data.get("quantity"), item.quantity), unitCostCents: moneyToCents(data.get("unitCost")), unitPriceCents: preco ? moneyToCents(preco) : null,
      costType: String(data.get("costType") ?? "servico"), parentItemId: String(data.get("parentItemId") ?? "") || null, calcMemory: String(data.get("calcMemory") ?? ""),
    });
  }

  return (
    <Dialog open={item !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{etapa ? "Editar etapa" : "Editar item"}</DialogTitle>
          <DialogDescription>{etapa ? "A etapa agrupa itens e mostra o subtotal deles." : "Preço vazio volta ao automático: custo + BDI + margem desta versão."}</DialogDescription>
        </DialogHeader>
        {item ? (
          <form key={item.id} onSubmit={submit} className="space-y-4">
            {etapa ? (
              <div><label htmlFor="item-edit-descricao" className={rotulo}>Nome da etapa</label><Input id="item-edit-descricao" name="description" defaultValue={item.description} minLength={2} maxLength={300} required /></div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
                  <div><label htmlFor="item-edit-codigo" className={rotulo}>Código</label><Input id="item-edit-codigo" name="code" defaultValue={item.code ?? ""} maxLength={40} /></div>
                  <div><label htmlFor="item-edit-descricao" className={rotulo}>Descrição</label><Input id="item-edit-descricao" name="description" defaultValue={item.description} minLength={2} maxLength={300} required /></div>
                </div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div><label htmlFor="item-edit-unidade" className={rotulo}>Unidade</label><Input id="item-edit-unidade" name="unit" defaultValue={item.unit} maxLength={16} required /></div>
                  <div><label htmlFor="item-edit-quantidade" className={rotulo}>Quantidade</label><Input id="item-edit-quantidade" name="quantity" type="number" min="0" step="0.0001" defaultValue={String(item.quantity)} required /></div>
                  <div><label htmlFor="item-edit-custo" className={rotulo}>Custo un. (R$)</label><Input id="item-edit-custo" name="unitCost" inputMode="decimal" defaultValue={valorParaCampo(item.unitCostCents)} /></div>
                  <div><label htmlFor="item-edit-preco" className={rotulo}>Preço un. (R$)</label><Input id="item-edit-preco" name="unitPrice" inputMode="decimal" defaultValue={automatico ? "" : valorParaCampo(item.unitPriceCents)} placeholder="Automático" /></div>
                </div>
                <CamposDeClassificacao etapas={etapas} item={item} prefixo="item-edit" />
              </>
            )}
            <Button type="submit" disabled={saving} className="w-full">{saving ? <LoaderCircle className="animate-spin" /> : <Check />}Salvar</Button>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
