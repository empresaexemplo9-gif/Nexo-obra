"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { conferirNota, notaSchema, type RegistroNota } from "@/lib/conferencia-nota";
import { api, dinheiro, numero, lerCentavos, lerQuantidade, mensagem, type PedidoResumo } from "./comum";

function Resultado({ resultado: r }: { resultado: ReturnType<typeof conferirNota> }) {
  return (
    <div className="grid gap-2 rounded-md bg-drap-50 p-3">
      <strong>
        Diferença de preço {dinheiro(r.diferencaPreco)} · Total calculado {dinheiro(r.calculado)}
      </strong>
      <p>
        Frete acumulado {dinheiro(r.frete)} de {dinheiro(r.fretePrevisto)} · Desconto acumulado {dinheiro(r.desconto)}{" "}
        de {dinheiro(r.descontoPrevisto)}
      </p>
      {r.alertas.length ? (
        r.alertas.map((a) => (
          <p key={a} className="font-semibold text-amber-900">
            {a}
          </p>
        ))
      ) : (
        <p>Sem divergências nas linhas informadas.</p>
      )}
      <div className="max-h-72 divide-y overflow-auto">
        {r.detalhes.map((i) => (
          <div key={i.id} className="py-2">
            <strong>
              {i.description} · {i.unit}
            </strong>
            <p>
              Pedido {numero(i.quantity)} · Recebido {numero(i.receivedQuantity)} · Entrega pendente{" "}
              {numero(i.entregar)}
            </p>
            <p>
              Já faturado {numero(i.anterior)} · Nesta nota {numero(i.faturado)} ·{" "}
              {i.saldo < 0 ? "Excesso sobre o recebido" : "Recebido a faturar"} {numero(Math.abs(i.saldo))}
            </p>
            {i.cobrado !== null && (
              <p className={i.preco !== i.cobrado ? "font-semibold text-amber-900" : ""}>
                Acordado {dinheiro(i.preco)} · Nota {dinheiro(i.cobrado)} · Diferença {dinheiro(i.diferenca)}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

type Props = {
  request: PedidoResumo;
  items: Parameters<typeof conferirNota>[0];
  quotes: (Parameters<typeof conferirNota>[1] & { id: string; supplierName: string })[];
  canEdit: boolean;
  reload: () => Promise<void>;
};
export function ConferirNotas({ request, items, quotes, canEdit, reload }: Props) {
  const url = `/api/compras/${request.id}/notas`;
  const [notes, setNotes] = useState<RegistroNota[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState("");
  const [total, setTotal] = useState("");
  const [freight, setFreight] = useState("");
  const [discount, setDiscount] = useState("");
  const [reason, setReason] = useState("");
  const [supplier, setSupplier] = useState("");
  const [rows, setRows] = useState<Record<string, { q?: string; p?: string }>>({});
  const quote = quotes.find((q) => q.id === request.selectedQuoteId);
  useEffect(() => {
    let live = true;
    api<{ notes: RegistroNota[]; revision: number }>(url)
      .then((r) => {
        if (r.revision !== request.revision) throw new Error("O pedido mudou. Reabra para atualizar os saldos.");
        if (live) setNotes(r.notes);
      })
      .catch((e) => {
        if (live) setError(mensagem(e, "Erro ao carregar notas."));
      });
    return () => {
      live = false;
    };
  }, [url, request.revision]);
  if (!quote) return null;
  const parsed = notaSchema.safeParse({
    number,
    supplierId: supplier,
    totalCents: lerCentavos(total, null),
    freightCents: lerCentavos(freight),
    discountCents: lerCentavos(discount),
    reason,
    items: items
      .filter((i) => rows[i.id]?.q || rows[i.id]?.p)
      .map((i) => ({
        itemId: i.id,
        quantity: lerQuantidade(rows[i.id].q ?? ""),
        unitPriceCents: lerCentavos(rows[i.id].p ?? "", null),
      })),
  });
  const past = notes?.filter((n) => !n.void_at).map((n) => n.data.nota) ?? [];
  let result,
    warning = "";
  if (parsed.success && notes)
    try {
      result = conferirNota(items, quote, past, parsed.data);
      if (past.some((n) => n.number === parsed.data.number)) warning = "Nota já conferida para este fornecedor.";
    } catch (e) {
      warning = mensagem(e, "Confira os valores.");
    }
  async function save(body: object) {
    setBusy(true);
    try {
      await api(url, { method: "POST", body: JSON.stringify({ ...body, revision: request.revision }) });
      toast.success("Conferência atualizada");
      await reload();
    } catch (e) {
      toast.error(mensagem(e, "Não foi possível gravar."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="grid gap-3 rounded-xl border bg-white p-5 text-sm">
      <h2 className="text-lg font-semibold">Conferência de notas</h2>
      {error ? (
        <p role="alert">{error}</p>
      ) : !notes ? (
        <p>Carregando histórico…</p>
      ) : (
        <>
          {notes.map((n) => (
            <details key={n.id} className="border-b pb-2">
              <summary className="cursor-pointer">
                Nota {n.data.nota.number} · {dinheiro(n.data.nota.totalCents)} ·{" "}
                {n.void_at ? "Cancelada" : n.data.resultado.alertas.length + " alerta(s)"}
              </summary>
              <p>
                {n.author_name} · {new Date(n.created_at).toLocaleString("pt-BR")} · {n.data.nota.reason}
              </p>
              <Resultado resultado={n.data.resultado} />
              {n.void_at ? (
                <p>
                  Cancelada por {n.void_by} · {n.void_reason}
                </p>
              ) : (
                canEdit && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      const reason = window.prompt("Motivo para cancelar esta conferência (mínimo de três caracteres)");
                      if (reason?.trim().length && reason.trim().length >= 3) void save({ voidId: n.id, reason });
                    }}
                  >
                    Cancelar conferência
                  </Button>
                )
              )}
            </details>
          ))}
          {canEdit && request.status !== "cancelado" && (
            <Button type="button" variant="outline" onClick={() => setOpen(!open)}>
              {open ? "Recolher" : "Conferir nova nota"}
            </Button>
          )}
          {open && canEdit && (
            <div className="grid gap-3">
              <p>
                Transcreva a nota deste pedido. Deixe vazias as duas colunas dos itens ausentes. A conferência não
                movimenta estoque nem gera pagamento.
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(supplier)}
                  onChange={(e) => setSupplier(e.target.checked ? quote.supplierId : "")}
                />{" "}
                Confirmei o emitente · {quote.supplierName}
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                <label>
                  Série e número
                  <Input
                    value={number}
                    placeholder="1/12345"
                    maxLength={80}
                    onChange={(e) => setNumber(e.target.value)}
                  />
                </label>
                <label>
                  Total da nota (R$)
                  <Input inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
                </label>
                <label>
                  Frete (R$)
                  <Input
                    inputMode="decimal"
                    placeholder="0,00"
                    value={freight}
                    onChange={(e) => setFreight(e.target.value)}
                  />
                </label>
                <label>
                  Desconto (R$)
                  <Input
                    inputMode="decimal"
                    placeholder="0,00"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                  />
                </label>
              </div>
              <div className="max-h-80 divide-y overflow-auto">
                {items.map((i) => (
                  <div key={i.id} className="grid items-center gap-2 py-2 sm:grid-cols-[1fr_6rem_7rem]">
                    <span>
                      {i.description} · {numero(i.receivedQuantity)} de {numero(i.quantity)} {i.unit} ·{" "}
                      {dinheiro(quote.prices[i.id])}/un.
                    </span>
                    <label>
                      Qtd. na nota
                      <Input
                        inputMode="decimal"
                        value={rows[i.id]?.q ?? ""}
                        onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], q: e.target.value } })}
                      />
                    </label>
                    <label>
                      R$ unitário
                      <Input
                        inputMode="decimal"
                        value={rows[i.id]?.p ?? ""}
                        onChange={(e) => setRows({ ...rows, [i.id]: { ...rows[i.id], p: e.target.value } })}
                      />
                    </label>
                  </div>
                ))}
              </div>
              {result && <Resultado resultado={result} />}
              {warning && <p role="alert">{warning}</p>}
              {!parsed.success && (
                <p>
                  Confirme o emitente e preencha série, número, total e ao menos uma linha com quantidade e preço
                  válidos.
                </p>
              )}
              {Boolean(result?.alertas.length) && (
                <label>
                  Como tratar as divergências?
                  <Input value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
                </label>
              )}
              <Button
                disabled={busy || !result || !!warning || (!!result.alertas.length && reason.trim().length < 3)}
                onClick={() => {
                  if (parsed.success) void save({ nota: parsed.data });
                }}
              >
                Registrar conferência
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
