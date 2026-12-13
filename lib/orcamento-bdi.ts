// Composição do BDI pela fórmula do Acórdão TCU 2622/2013 – Plenário:
//   BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L) / (1 − I)) − 1
// Módulo puro: serve ao servidor (que grava o percentual) e à calculadora da tela.
// Tudo aqui é percentual, nunca dinheiro.

export type ComposicaoBdi = {
  /** AC — administração central. */
  administracaoCentral: number;
  /** S — seguro. */
  seguro: number;
  /** R — risco. */
  risco: number;
  /** G — garantia. */
  garantia: number;
  /** DF — despesa financeira. */
  despesaFinanceira: number;
  /** L — lucro. */
  lucro: number;
  /** I — tributos sobre o faturamento, somados. */
  pis: number;
  cofins: number;
  iss: number;
  cprb: number;
};

export const PARCELAS_BDI: readonly { campo: keyof ComposicaoBdi; sigla: string; rotulo: string }[] = [
  { campo: "administracaoCentral", sigla: "AC", rotulo: "Administração central" },
  { campo: "seguro", sigla: "S", rotulo: "Seguro" },
  { campo: "risco", sigla: "R", rotulo: "Risco" },
  { campo: "garantia", sigla: "G", rotulo: "Garantia" },
  { campo: "despesaFinanceira", sigla: "DF", rotulo: "Despesa financeira" },
  { campo: "lucro", sigla: "L", rotulo: "Lucro" },
  { campo: "pis", sigla: "I", rotulo: "PIS" },
  { campo: "cofins", sigla: "I", rotulo: "COFINS" },
  { campo: "iss", sigla: "I", rotulo: "ISS" },
  { campo: "cprb", sigla: "I", rotulo: "CPRB" },
];

export const COMPOSICAO_BDI_VAZIA: ComposicaoBdi = {
  administracaoCentral: 0, seguro: 0, risco: 0, garantia: 0, despesaFinanceira: 0, lucro: 0, pis: 0, cofins: 0, iss: 0, cprb: 0,
};

/** Limite do percentual de BDI aceito pelo orçamento. */
export const BDI_MAXIMO = 200;

/** Soma dos tributos (I), em percentual. */
export function tributosBdi(composicao: ComposicaoBdi) {
  return composicao.pis + composicao.cofins + composicao.iss + composicao.cprb;
}

/** Diz por que a composição não pode ser calculada; `null` quando está em ordem. */
export function erroDaComposicaoBdi(composicao: ComposicaoBdi): string | null {
  for (const { campo, rotulo } of PARCELAS_BDI) {
    const valor = composicao[campo];
    if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0 || valor > 100) return `${rotulo}: informe um percentual entre 0 e 100.`;
  }
  if (tributosBdi(composicao) >= 100) return "A soma dos tributos precisa ficar abaixo de 100%.";
  const bdi = bdiExato(composicao);
  if (bdi > BDI_MAXIMO) return `O BDI calculado passa de ${BDI_MAXIMO}%. Revise as parcelas.`;
  return null;
}

function bdiExato(c: ComposicaoBdi) {
  const base = 1 + (c.administracaoCentral + c.seguro + c.risco + c.garantia) / 100;
  return (base * (1 + c.despesaFinanceira / 100) * (1 + c.lucro / 100) / (1 - tributosBdi(c) / 100) - 1) * 100;
}

/** BDI em percentual, com duas casas. Lança erro se a composição for inválida. */
export function calcularBdi(composicao: ComposicaoBdi): number {
  const erro = erroDaComposicaoBdi(composicao);
  if (erro) throw new Error(erro);
  return Math.round(bdiExato(composicao) * 100) / 100;
}

/** Lê a composição gravada no banco. Texto inválido vira `null`, nunca um BDI inventado. */
export function lerComposicaoBdi(json: string | null | undefined): ComposicaoBdi | null {
  if (!json) return null;
  try {
    const bruto = JSON.parse(json) as Record<string, unknown>;
    const composicao = { ...COMPOSICAO_BDI_VAZIA };
    for (const { campo } of PARCELAS_BDI) {
      if (typeof bruto[campo] !== "number") return null;
      composicao[campo] = bruto[campo] as number;
    }
    return erroDaComposicaoBdi(composicao) ? null : composicao;
  } catch { return null; }
}
