"use client";

import { useState, type FormEvent } from "react";
import { Check, LoaderCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { BDI_MAXIMO, calcularBdi, COMPOSICAO_BDI_VAZIA, erroDaComposicaoBdi, PARCELAS_BDI, tributosBdi, type ComposicaoBdi } from "@/lib/orcamento-bdi";

import { porcento, type Budget } from "./comum";

const rotulo = "mb-1.5 block text-sm font-medium";
type Campos = Record<keyof ComposicaoBdi, string>;

const paraCampos = (composicao: ComposicaoBdi) => Object.fromEntries(PARCELAS_BDI.map(({ campo }) => [campo, String(composicao[campo])])) as Campos;
function paraNumeros(campos: Campos): ComposicaoBdi {
  // Campo type="number" entrega ponto decimal; vazio conta como zero.
  return Object.fromEntries(PARCELAS_BDI.map(({ campo }) => [campo, campos[campo].trim() === "" ? 0 : Number(campos[campo])])) as ComposicaoBdi;
}

type Props = {
  budget: Budget;
  saving: boolean;
  onClose: () => void;
  onSave: (changes: { bdiPercent?: number; bdiBreakdown?: ComposicaoBdi; marginPercent: number }) => void;
};

/** BDI e margem da versão. O percentual pode ser digitado ou composto pela fórmula do TCU. */
export function BdiDialog({ budget, saving, onClose, onSave }: Props) {
  const [compor, setCompor] = useState(Boolean(budget.bdiBreakdown));
  const [bdi, setBdi] = useState(String(budget.bdiPercent));
  const [margem, setMargem] = useState(String(budget.marginPercent));
  const [campos, setCampos] = useState<Campos>(paraCampos(budget.bdiBreakdown ?? COMPOSICAO_BDI_VAZIA));

  const composicao = paraNumeros(campos);
  const erroComposicao = compor ? erroDaComposicaoBdi(composicao) : null;
  // Prévia para quem digita. O servidor refaz a conta e é o resultado dele que fica gravado.
  const calculado = compor && !erroComposicao ? calcularBdi(composicao) : null;
  const bdiNumero = Number(bdi), margemNumero = Number(margem);
  const erroDireto = !compor && (bdi.trim() === "" || !Number.isFinite(bdiNumero) || bdiNumero < 0 || bdiNumero > BDI_MAXIMO) ? `Informe um BDI entre 0 e ${BDI_MAXIMO}%.` : null;
  const erroMargem = margem.trim() === "" || !Number.isFinite(margemNumero) || margemNumero < 0 || margemNumero > 200 ? "Informe uma margem entre 0 e 200%." : null;
  const erro = erroComposicao ?? erroDireto ?? erroMargem;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (erro || saving) return;
    onSave(compor ? { bdiBreakdown: composicao, marginPercent: margemNumero } : { bdiPercent: bdiNumero, marginPercent: margemNumero });
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>BDI e margem</DialogTitle>
          <DialogDescription>Ao salvar, os itens com preço automático são reprecificados. Preço digitado à mão fica como está.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="bdi-percentual" className={rotulo}>BDI (%)</label>
              {compor
                ? <output id="bdi-percentual" aria-live="polite" className="metric-number flex h-9 items-center rounded-md border border-drap-200 bg-drap-50 px-3 text-sm font-semibold">{calculado === null ? "—" : porcento(calculado)}</output>
                : <Input id="bdi-percentual" type="number" min="0" max={BDI_MAXIMO} step="0.01" value={bdi} onChange={(event) => setBdi(event.target.value)} required />}
            </div>
            <div><label htmlFor="bdi-margem" className={rotulo}>Margem (%)</label><Input id="bdi-margem" type="number" min="0" max="200" step="0.01" value={margem} onChange={(event) => setMargem(event.target.value)} required /></div>
          </div>
          <label className="flex items-center gap-3 rounded-md border bg-drap-50 p-3 text-sm"><Checkbox checked={compor} onCheckedChange={(value) => setCompor(value === true)} />Compor o BDI pelas parcelas (Acórdão TCU 2622/2013)</label>
          {compor ? (
            <fieldset className="space-y-3">
              <legend className="text-xs text-drap-500">BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L) ÷ (1 − I)) − 1 · I = {porcento(Math.round(tributosBdi(composicao) * 100) / 100)}</legend>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {PARCELAS_BDI.map(({ campo, sigla, rotulo: nome }) => (
                  <div key={campo}>
                    <label htmlFor={`bdi-${campo}`} className="mb-1 block text-xs font-medium text-drap-700">{nome} ({sigla}) %</label>
                    <Input id={`bdi-${campo}`} type="number" min="0" max="100" step="0.01" value={campos[campo]} onChange={(event) => setCampos((atual) => ({ ...atual, [campo]: event.target.value }))} />
                  </div>
                ))}
              </div>
            </fieldset>
          ) : null}
          {erro ? <p role="alert" className="text-sm text-drap-danger">{erro}</p> : null}
          <Button type="submit" disabled={saving || Boolean(erro)} className="w-full">{saving ? <LoaderCircle className="animate-spin" /> : <Check />}Salvar e reprecificar</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
