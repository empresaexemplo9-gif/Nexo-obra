"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpenText, Building2, Calculator, FileSignature, Files, FolderKanban, ListChecks, LoaderCircle, Search, ShoppingCart, Target, Truck, Users, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type ResultadoDaBusca = { tipo: string; id: string; titulo: string; detalhe: string; modulo: string; projectId: string | null };

const TIPOS: Record<string, { rotulo: string; icone: LucideIcon }> = {
  obra: { rotulo: "Obras", icone: Building2 }, projeto: { rotulo: "Projetos", icone: FolderKanban },
  cliente: { rotulo: "Clientes", icone: Users }, oportunidade: { rotulo: "Oportunidades", icone: Target },
  tarefa: { rotulo: "Tarefas", icone: ListChecks }, orcamento: { rotulo: "Orçamentos", icone: Calculator },
  proposta: { rotulo: "Propostas", icone: FileSignature }, compra: { rotulo: "Pedidos de compra", icone: ShoppingCart },
  fornecedor: { rotulo: "Fornecedores", icone: Truck }, arquivo: { rotulo: "Arquivos", icone: Files },
};

/**
 * Busca em toda a empresa: Ctrl+K (ou ⌘K) abre de qualquer tela. O servidor só devolve o
 * que a pessoa pode ler; escolher um resultado leva ao módulo, já filtrado pelo nome.
 */
export function BuscaGlobal({ onEscolher }: { onEscolher: (resultado: ResultadoDaBusca) => void }) {
  const [aberta, setAberta] = useState(false);
  const [termo, setTermo] = useState("");
  const [resultados, setResultados] = useState<ResultadoDaBusca[]>([]);
  const [estado, setEstado] = useState<"parado" | "buscando" | "erro">("parado");
  const pedido = useRef(0);

  useEffect(() => {
    const atalho = (evento: KeyboardEvent) => {
      if ((evento.ctrlKey || evento.metaKey) && evento.key.toLowerCase() === "k") { evento.preventDefault(); setAberta((valor) => !valor); }
    };
    window.addEventListener("keydown", atalho);
    return () => window.removeEventListener("keydown", atalho);
  }, []);

  useEffect(() => {
    const texto = termo.trim();
    const numero = ++pedido.current;
    const espera = window.setTimeout(() => {
      if (texto.length < 2) { setResultados([]); setEstado("parado"); return; }
      setEstado("buscando");
      fetch(`/api/search?q=${encodeURIComponent(texto)}`, { cache: "no-store" })
        .then(async (resposta) => { if (!resposta.ok) throw new Error(); return resposta.json() as Promise<{ resultados: ResultadoDaBusca[] }>; })
        .then((corpo) => { if (numero === pedido.current) { setResultados(corpo.resultados); setEstado("parado"); } })
        .catch(() => { if (numero === pedido.current) { setResultados([]); setEstado("erro"); } });
    }, texto.length < 2 ? 0 : 220);
    return () => window.clearTimeout(espera);
  }, [termo]);

  const grupos = Object.keys(TIPOS).map((tipo) => ({ tipo, itens: resultados.filter((item) => item.tipo === tipo) })).filter((grupo) => grupo.itens.length);
  const fechar = (valor: boolean) => { setAberta(valor); if (!valor) { setTermo(""); setResultados([]); setEstado("parado"); } };

  return <>
    <Button variant="outline" size="sm" onClick={() => setAberta(true)} aria-label="Buscar em toda a empresa" className="h-10 shrink-0 gap-2 rounded-md bg-white text-drap-700">
      <Search aria-hidden="true" /><span className="hidden lg:inline">Buscar em tudo</span><kbd className="hidden rounded border border-drap-200 px-1.5 text-[0.65rem] text-drap-500 xl:inline">Ctrl K</kbd>
    </Button>
    <Dialog open={aberta} onOpenChange={fechar}>
      <DialogHeader className="sr-only"><DialogTitle>Buscar em toda a empresa</DialogTitle><DialogDescription>Clientes, obras, tarefas, orçamentos, propostas, compras, fornecedores e arquivos.</DialogDescription></DialogHeader>
      <DialogContent className="top-[12%] translate-y-0 overflow-hidden p-0 sm:max-w-2xl" showCloseButton={false}>
        <Command shouldFilter={false} label="Buscar em toda a empresa">
          <CommandInput value={termo} onValueChange={setTermo} placeholder="Nome, código, cliente, pedido…" />
          <CommandList className="max-h-[60svh]">
            {estado === "buscando" && !resultados.length ? <div className="flex items-center gap-2 px-4 py-6 text-sm text-drap-500"><LoaderCircle aria-hidden="true" className="size-4 animate-spin" />Buscando…</div> : null}
            {estado === "erro" ? <p role="alert" className="px-4 py-6 text-sm text-destructive">Não foi possível buscar agora. Tente de novo.</p> : null}
            {estado === "parado" && termo.trim().length < 2 ? <p className="flex items-center gap-2 px-4 py-6 text-sm text-drap-500"><BookOpenText aria-hidden="true" className="size-4" />Digite pelo menos duas letras. A busca olha só o que o seu acesso permite abrir.</p> : null}
            {estado === "parado" && termo.trim().length >= 2 && !resultados.length ? <CommandEmpty>Nada encontrado para “{termo.trim()}”.</CommandEmpty> : null}
            {grupos.map((grupo) => {
              const Icone = TIPOS[grupo.tipo].icone;
              return <CommandGroup key={grupo.tipo} heading={TIPOS[grupo.tipo].rotulo}>
                {grupo.itens.map((item) => <CommandItem key={`${item.tipo}-${item.id}`} value={`${item.tipo}-${item.id}`} onSelect={() => { fechar(false); onEscolher(item); }}>
                  <Icone aria-hidden="true" className="text-drap-500" />
                  <span className="min-w-0 flex-1 truncate">{item.titulo}</span>
                  <span className="max-w-[45%] truncate text-xs text-drap-500">{item.detalhe}</span>
                </CommandItem>)}
              </CommandGroup>;
            })}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  </>;
}
