"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ShoppingCart } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { rotuloStatus, type StatusCompra } from "@/lib/compras";
import { Carregando, Indisponivel, dataBr, pedir, reais } from "@/components/obra/comum";

type Pedido = { id: string; code: string; title: string; status: StatusCompra; neededBy: string | null; supplierName: string | null; totalCents: number | null };

const FECHADO: StatusCompra[] = ["comprado", "em_entrega", "entregue"];

/** Pedidos de compra desta obra, lidos do módulo Compras. */
export function ComprasDaObra({ projectId }: { projectId: string }) {
  const [pedidos, setPedidos] = useState<Pedido[] | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro("");
    try { setPedidos((await pedir<{ requests: Pedido[] }>(`/api/compras?projectId=${encodeURIComponent(projectId)}`)).requests ?? []); }
    catch (causa) { setPedidos(null); setErro(causa instanceof Error ? causa.message : "Não foi possível carregar os pedidos."); }
    finally { setCarregando(false); }
  }, [projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void carregar(), 0);
    return () => window.clearTimeout(timer);
  }, [carregar]);

  return (
    <Card className="workspace-card border-border">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div><CardTitle className="flex items-center gap-2 text-base"><ShoppingCart className="size-5 text-drap-600" />Compras desta obra</CardTitle><p className="mt-1 text-sm text-drap-500">Pedidos vinculados a esta obra no módulo Compras.</p></div>
        <Button asChild variant="outline" size="sm"><Link href="/?module=purchases">Abrir Compras</Link></Button>
      </CardHeader>
      <CardContent>
        {carregando ? <Carregando texto="Carregando pedidos…" />
          : erro || !pedidos ? <Indisponivel titulo="Pedidos indisponíveis" mensagem={erro || "Sem resposta do servidor."} onRetry={() => void carregar()} />
          : !pedidos.length ? <p className="rounded-md border border-dashed border-drap-200 bg-drap-50/70 p-5 text-sm text-drap-500">Nenhum pedido de compra vinculado a esta obra.</p>
          : <Table>
            <TableHeader><TableRow><TableHead>Pedido</TableHead><TableHead>Situação</TableHead><TableHead>Fornecedor</TableHead><TableHead>Precisa até</TableHead><TableHead className="text-right">Valor comprado</TableHead></TableRow></TableHeader>
            <TableBody>{pedidos.slice(0, 20).map((pedido) => <TableRow key={pedido.id}>
              <TableCell><span className="font-medium text-drap-900">{pedido.code}</span><span className="block max-w-[28ch] truncate text-xs text-drap-500" title={pedido.title}>{pedido.title}</span></TableCell>
              <TableCell><Badge variant="outline">{rotuloStatus[pedido.status] ?? pedido.status}</Badge></TableCell>
              <TableCell>{pedido.supplierName ?? "—"}</TableCell>
              <TableCell className="tabular-nums">{dataBr(pedido.neededBy)}</TableCell>
              <TableCell className="text-right tabular-nums">{FECHADO.includes(pedido.status) && pedido.totalCents !== null ? reais(pedido.totalCents) : "—"}</TableCell>
            </TableRow>)}</TableBody>
          </Table>}
        {pedidos && pedidos.length > 20 ? <p className="mt-3 text-xs text-drap-500">Mostrando 20 de {pedidos.length} pedidos. Veja todos em Compras.</p> : null}
      </CardContent>
    </Card>
  );
}
