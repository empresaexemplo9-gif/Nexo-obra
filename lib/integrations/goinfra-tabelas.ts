export const TABELAS_GOINFRA = [
  "obras-civis",
  "rodoviaria",
  "insumos-materiais",
  "insumos-mao-de-obra",
  "insumos-equipamentos",
] as const;
export type TabelaGoinfra = (typeof TABELAS_GOINFRA)[number];
export const rotuloTabelaGoinfra: Record<TabelaGoinfra, string> = {
  "obras-civis": "Obras civis",
  rodoviaria: "Rodoviária",
  "insumos-materiais": "Insumos · materiais",
  "insumos-mao-de-obra": "Insumos · mão de obra",
  "insumos-equipamentos": "Insumos · equipamentos",
};
export const REGIMES_GOINFRA = ["Desonerado", "NaoDesonerado"] as const;
export const rotuloRegimeGoinfra: Record<(typeof REGIMES_GOINFRA)[number], string> = {
  Desonerado: "Desonerada",
  NaoDesonerado: "Não desonerada",
};
