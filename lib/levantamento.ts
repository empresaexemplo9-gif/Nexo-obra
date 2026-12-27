import { areaM2, pisoLabels, type Comodo } from "@/lib/layout";

export type EscolhaPiso = {
  roomId: string;
  loss: number;
  deduction: number;
  coverage: number | null;
  costCents: number;
  productId: string | null;
};
export type OrigemPiso = EscolhaPiso & {
  edited?: boolean;
  labor?: boolean;
  layoutId: string;
  revision: number;
  room: string;
  floor: string;
  area: number;
  unit: string;
  covered: number;
};
export function unidadePiso(unit: string) {
  const u = unit.trim().toLowerCase();
  return ["cx", "caixa", "caixas", "cx."].includes(u) ? "cx" : ["m²", "m2"].includes(u) ? "m²" : null;
}
export const numPiso = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
export function levantarPiso(room: Comodo, choice: EscolhaPiso) {
  const area = Math.round(areaM2(room.pontos) * 10000) / 10000;
  const net = Math.round((area - choice.deduction) * 10000) / 10000;
  const material = Math.round(net * (100 + choice.loss) * 100) / 10000;
  const quantity =
    choice.coverage === null
      ? Math.round(material * 1000) / 1000
      : Math.ceil(Math.round(material * 10000) / Math.round(choice.coverage * 10000));
  const unit = choice.coverage === null ? "m²" : "cx";
  const covered = Math.round(quantity * (choice.coverage ?? 1) * 10000) / 10000;
  const floor = pisoLabels[room.piso];
  const name = room.nome || "Ambiente sem nome";
  const calc =
    `${name} · ${floor} · (${numPiso(area)} − ${numPiso(choice.deduction)}) m² + ${numPiso(choice.loss)}% de perda = ${numPiso(material)} m²` +
    (choice.coverage ? ` · ${numPiso(choice.coverage)} m²/cx · ${quantity} cx cobrem ${numPiso(covered)} m²` : "");
  const valid =
    [area, net, material, quantity, choice.costCents, choice.loss, choice.deduction].every(Number.isFinite) &&
    net > 0 &&
    choice.deduction >= 0 &&
    choice.loss >= 0 &&
    choice.loss <= 100 &&
    quantity > 0 &&
    quantity <= 1000000 &&
    (choice.coverage === null || choice.coverage >= 0.0001) &&
    choice.costCents >= 0;
  return {
    area,
    net,
    material,
    quantity,
    unit,
    covered,
    floor,
    name,
    calc,
    valid,
    totalCents: Math.round(quantity * choice.costCents),
  };
}
