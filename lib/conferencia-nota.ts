import { z } from "zod";

const centavos = z.number().int().min(0).max(100_000_000_000);
export const notaSchema = z
  .object({
    number: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9 .\/-]+$/)
      .transform((s) => s.replace(/\s/g, "").toUpperCase()),
    supplierId: z.string().min(1),
    items: z
      .array(
        z.object({ itemId: z.string().min(1), quantity: z.number().positive().max(1e9), unitPriceCents: centavos }),
      )
      .min(1)
      .max(200),
    freightCents: centavos,
    discountCents: centavos,
    totalCents: centavos,
    reason: z.string().trim().max(1000).default(""),
  })
  .strict();
export type Nota = z.infer<typeof notaSchema>;
type Item = { id: string; description: string; unit: string; receivedQuantity: number; quantity: number };
type Oferta = { supplierId: string; prices: Record<string, number>; freightCents: number; discountCents: number };
const arredondar = (x: number) => Math.round(x * 1e6) / 1e6;
export function conferirNota(items: Item[], quote: Oferta, anteriores: Nota[], nota: Nota) {
  if (nota.supplierId !== quote.supplierId) throw new Error("O fornecedor não corresponde ao pedido.");
  const qtd = new Map<string, number>();
  let frete = nota.freightCents,
    desconto = nota.discountCents;
  for (const n of anteriores) {
    frete += n.freightCents;
    desconto += n.discountCents;
    for (const i of n.items) qtd.set(i.itemId, (qtd.get(i.itemId) ?? 0) + i.quantity);
  }
  const linhas = new Map(nota.items.map((i) => [i.itemId, i]));
  if (linhas.size !== nota.items.length || nota.items.some((i) => !items.find((r) => r.id === i.itemId)))
    throw new Error("Confira se as linhas da nota pertencem ao pedido e não estão repetidas.");
  const detalhes = items.map((i) => {
    const linha = linhas.get(i.id);
    const anterior = arredondar(qtd.get(i.id) ?? 0);
    const faturado = linha?.quantity ?? 0;
    const preco = quote.prices[i.id];
    if (!Number.isFinite(preco)) throw new Error("A cotação está incompleta.");
    const valor = Math.round(faturado * (linha?.unitPriceCents ?? 0));
    const diferenca = valor - Math.round(faturado * preco);
    return {
      ...i,
      anterior,
      faturado,
      preco,
      cobrado: linha?.unitPriceCents ?? null,
      valor,
      diferenca,
      entregar: arredondar(i.quantity - i.receivedQuantity),
      saldo: arredondar(i.receivedQuantity - anterior - faturado),
      restante: arredondar(i.quantity - anterior - faturado),
    };
  });
  const calculado = detalhes.reduce((s, i) => s + i.valor, 0) + nota.freightCents - nota.discountCents;
  if (!Number.isSafeInteger(calculado) || calculado < 0) throw new Error("Confira os valores e descontos da nota.");
  const diferencaPreco = detalhes.reduce((s, i) => s + i.diferenca, 0);
  const alertas: string[] = [];
  if (detalhes.some((i) => i.cobrado !== null && i.preco !== i.cobrado))
    alertas.push("Preço unitário diferente da cotação.");
  if (detalhes.some((i) => i.saldo < 0)) alertas.push("Quantidade faturada superior à recebida.");
  if (detalhes.some((i) => i.restante < 0)) alertas.push("Quantidade acima do pedido.");
  const completo = detalhes.every((i) => i.restante <= 0);
  if (frete > quote.freightCents || (completo && frete !== quote.freightCents))
    alertas.push("Frete acumulado diferente do combinado.");
  if (desconto > quote.discountCents || (completo && desconto !== quote.discountCents))
    alertas.push("Desconto acumulado diferente do combinado.");
  if (nota.totalCents !== calculado) alertas.push("Total informado não bate com as linhas, o frete e o desconto.");
  return {
    detalhes,
    alertas,
    calculado,
    diferencaPreco,
    frete,
    desconto,
    fretePrevisto: quote.freightCents,
    descontoPrevisto: quote.discountCents,
  };
}
export type RegistroNota = {
  id: string;
  author_name: string;
  created_at: string;
  void_reason: string | null;
  void_by: string | null;
  void_at: string | null;
  data: { nota: Nota; resultado: ReturnType<typeof conferirNota> };
};
