// Análises do orçamento: Curva ABC, resumo por tipo de custo, comparação entre versões e
// inconsistências. Módulo puro — recebe as linhas já carregadas e não toca em banco.
// Dinheiro entra e sai em centavos inteiros; percentuais são só para exibição.

export const TIPOS_DE_CUSTO = ["material", "mao_de_obra", "equipamento", "terceiros", "servico"] as const;
export type TipoDeCusto = typeof TIPOS_DE_CUSTO[number];

export const ROTULO_TIPO_DE_CUSTO: Record<TipoDeCusto, string> = {
  material: "Material", mao_de_obra: "Mão de obra", equipamento: "Equipamento", terceiros: "Terceiros", servico: "Serviço",
};

/** Linha do orçamento como as análises precisam. Grupo (etapa) não tem valor próprio. */
export type LinhaOrcamento = {
  id: string;
  kind: "item" | "group";
  parentItemId: string | null;
  code: string | null;
  description: string;
  unit: string;
  quantity: number;
  unitCostCents: number;
  unitPriceCents: number;
  /** round(quantidade × preço unitário), em centavos. */
  totalCents: number;
  /** round(quantidade × custo unitário), em centavos. */
  costTotalCents: number;
  costType: TipoDeCusto;
};

const itens = (linhas: readonly LinhaOrcamento[]) => linhas.filter((linha) => linha.kind === "item");
const somar = (valores: readonly number[]) => valores.reduce((soma, valor) => soma + valor, 0);
/** Percentual com duas casas, só para exibir. */
const percentual = (parte: number, total: number) => total > 0 ? Math.round((parte / total) * 10000) / 100 : 0;

export function normalizarTexto(texto: string) {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
}
const chaveCodigo = (linha: LinhaOrcamento) => linha.code?.trim() ? normalizarTexto(linha.code) : null;
const chaveDescricao = (linha: LinhaOrcamento) => `${normalizarTexto(linha.description)}|${normalizarTexto(linha.unit)}`;

// ── Curva ABC ─────────────────────────────────────────────────────────────────────────

export const LIMITE_CLASSE_A = 80;
export const LIMITE_CLASSE_B = 95;

export type ClasseAbc = "A" | "B" | "C";
export type LinhaAbc = {
  itemId: string; code: string | null; description: string; unit: string; quantity: number;
  totalCents: number; sharePercent: number; cumulativeCents: number; cumulativePercent: number; classe: ClasseAbc;
};
export type CurvaAbc = {
  totalCents: number;
  linhas: LinhaAbc[];
  classes: Record<ClasseAbc, { count: number; totalCents: number; sharePercent: number }>;
};

/**
 * Curva ABC pelo valor total da linha, do maior para o menor. A classe sai do acumulado
 * ANTES do item: abaixo de 80% é A, abaixo de 95% é B, o resto é C. Assim o item que cruza
 * o limite ainda pertence à classe que ele fecha, e o maior item é sempre A.
 * A comparação é feita em centavos inteiros (acumulado × 100 < total × limite).
 */
export function curvaAbc(linhas: readonly LinhaOrcamento[]): CurvaAbc {
  const ordenadas = [...itens(linhas)].sort((a, b) => b.totalCents - a.totalCents || a.description.localeCompare(b.description, "pt-BR") || a.id.localeCompare(b.id));
  const totalCents = somar(ordenadas.map((linha) => linha.totalCents));
  const classes: CurvaAbc["classes"] = { A: { count: 0, totalCents: 0, sharePercent: 0 }, B: { count: 0, totalCents: 0, sharePercent: 0 }, C: { count: 0, totalCents: 0, sharePercent: 0 } };
  let acumulado = 0;
  const resultado = ordenadas.map((linha): LinhaAbc => {
    const antes = acumulado;
    acumulado += linha.totalCents;
    const classe: ClasseAbc = totalCents <= 0 || linha.totalCents <= 0 ? "C"
      : antes * 100 < totalCents * LIMITE_CLASSE_A ? "A"
      : antes * 100 < totalCents * LIMITE_CLASSE_B ? "B" : "C";
    classes[classe].count += 1;
    classes[classe].totalCents += linha.totalCents;
    return {
      itemId: linha.id, code: linha.code, description: linha.description, unit: linha.unit, quantity: linha.quantity,
      totalCents: linha.totalCents, sharePercent: percentual(linha.totalCents, totalCents),
      cumulativeCents: acumulado, cumulativePercent: percentual(acumulado, totalCents), classe,
    };
  });
  for (const classe of ["A", "B", "C"] as const) classes[classe].sharePercent = percentual(classes[classe].totalCents, totalCents);
  return { totalCents, linhas: resultado, classes };
}

// ── Resumo por tipo de custo ──────────────────────────────────────────────────────────

export type ResumoTipo = { costType: TipoDeCusto; label: string; count: number; costCents: number; totalCents: number; sharePercent: number };

export function resumoPorTipo(linhas: readonly LinhaOrcamento[]): { costCents: number; totalCents: number; tipos: ResumoTipo[] } {
  const validos = itens(linhas);
  const totalCents = somar(validos.map((linha) => linha.totalCents));
  const tipos = TIPOS_DE_CUSTO.map((costType): ResumoTipo => {
    const doTipo = validos.filter((linha) => linha.costType === costType);
    const total = somar(doTipo.map((linha) => linha.totalCents));
    return { costType, label: ROTULO_TIPO_DE_CUSTO[costType], count: doTipo.length, costCents: somar(doTipo.map((linha) => linha.costTotalCents)), totalCents: total, sharePercent: percentual(total, totalCents) };
  });
  return { costCents: somar(tipos.map((tipo) => tipo.costCents)), totalCents, tipos };
}

// ── Comparação entre versões ──────────────────────────────────────────────────────────

export type LinhaComparada = { itemId: string; code: string | null; description: string; unit: string; quantity: number; unitPriceCents: number; totalCents: number };
export type LinhaAlterada = {
  code: string | null; description: string; unit: string;
  before: LinhaComparada; after: LinhaComparada;
  quantityChanged: boolean; priceChanged: boolean;
  quantityDelta: number; unitPriceDeltaCents: number; totalDeltaCents: number;
};
export type Comparacao = {
  baseTotalCents: number; currentTotalCents: number; differenceCents: number; differencePercent: number;
  added: LinhaComparada[]; removed: LinhaComparada[]; changed: LinhaAlterada[]; unchangedCount: number;
};

const comparada = (linha: LinhaOrcamento): LinhaComparada => ({ itemId: linha.id, code: linha.code, description: linha.description, unit: linha.unit, quantity: linha.quantity, unitPriceCents: linha.unitPriceCents, totalCents: linha.totalCents });

/**
 * Compara a versão `atual` com a versão `base`. Os itens casam primeiro por código (quando
 * os dois lados têm) e o que sobrar casa por descrição + unidade normalizadas. Itens
 * repetidos casam na ordem em que aparecem.
 */
export function compararVersoes(base: readonly LinhaOrcamento[], atual: readonly LinhaOrcamento[]): Comparacao {
  const daBase = itens(base), daAtual = itens(atual);
  const pares: [LinhaOrcamento, LinhaOrcamento][] = [];
  const baseLivre = new Set(daBase), atualLivre = new Set(daAtual);
  const casar = (chave: (linha: LinhaOrcamento) => string | null) => {
    const fila = new Map<string, LinhaOrcamento[]>();
    for (const linha of daBase) {
      const k = baseLivre.has(linha) ? chave(linha) : null;
      if (k !== null) fila.set(k, [...(fila.get(k) ?? []), linha]);
    }
    for (const linha of daAtual) {
      const k = atualLivre.has(linha) ? chave(linha) : null;
      const par = k === null ? undefined : fila.get(k)?.shift();
      if (par) { pares.push([par, linha]); baseLivre.delete(par); atualLivre.delete(linha); }
    }
  };
  casar(chaveCodigo);
  casar(chaveDescricao);

  const changed: LinhaAlterada[] = [];
  let unchangedCount = 0;
  for (const [antes, depois] of pares) {
    const quantityChanged = antes.quantity !== depois.quantity, priceChanged = antes.unitPriceCents !== depois.unitPriceCents;
    if (!quantityChanged && !priceChanged) { unchangedCount += 1; continue; }
    changed.push({
      code: depois.code, description: depois.description, unit: depois.unit, before: comparada(antes), after: comparada(depois),
      quantityChanged, priceChanged,
      quantityDelta: Math.round((depois.quantity - antes.quantity) * 10000) / 10000,
      unitPriceDeltaCents: depois.unitPriceCents - antes.unitPriceCents, totalDeltaCents: depois.totalCents - antes.totalCents,
    });
  }
  const baseTotalCents = somar(daBase.map((linha) => linha.totalCents)), currentTotalCents = somar(daAtual.map((linha) => linha.totalCents));
  return {
    baseTotalCents, currentTotalCents, differenceCents: currentTotalCents - baseTotalCents,
    differencePercent: baseTotalCents > 0 ? Math.round(((currentTotalCents - baseTotalCents) / baseTotalCents) * 10000) / 100 : 0,
    added: daAtual.filter((linha) => atualLivre.has(linha)).map(comparada),
    removed: daBase.filter((linha) => baseLivre.has(linha)).map(comparada),
    changed, unchangedCount,
  };
}

// ── Inconsistências ───────────────────────────────────────────────────────────────────

export const LIMITE_CONCENTRACAO_PERCENT = 30;

export type TipoInconsistencia = "custo_zero" | "preco_abaixo_do_custo" | "quantidade_zero" | "duplicado" | "grupo_vazio" | "concentracao";
export type Inconsistencia = {
  type: TipoInconsistencia; severity: "erro" | "aviso";
  /** Linha de origem: é para onde a tela leva. */
  itemId: string; itemDescription: string; message: string;
};

/**
 * Problemas que o orçamentista quer ver antes de enviar. Cada um aponta a linha de origem.
 * A concentração só vale com mais de um item: num orçamento de um item só ela é 100% por
 * definição e não diz nada.
 */
export function inconsistencias(linhas: readonly LinhaOrcamento[]): Inconsistencia[] {
  const achadas: Inconsistencia[] = [];
  const validos = itens(linhas);
  const totalCents = somar(validos.map((linha) => linha.totalCents));
  const vistos = new Map<string, LinhaOrcamento>();
  const apontar = (linha: LinhaOrcamento, type: TipoInconsistencia, severity: Inconsistencia["severity"], message: string) =>
    achadas.push({ type, severity, itemId: linha.id, itemDescription: linha.description, message });

  for (const linha of linhas) {
    if (linha.kind === "group") {
      if (!validos.some((item) => item.parentItemId === linha.id)) apontar(linha, "grupo_vazio", "aviso", "Etapa sem nenhum item.");
      continue;
    }
    if (linha.quantity === 0) apontar(linha, "quantidade_zero", "erro", "Quantidade zero: o item não entra no total.");
    if (linha.unitCostCents === 0) apontar(linha, "custo_zero", "aviso", "Custo unitário zerado.");
    if (linha.unitPriceCents < linha.unitCostCents) apontar(linha, "preco_abaixo_do_custo", "erro", "Preço unitário abaixo do custo.");
    const chave = chaveCodigo(linha) ? `c:${chaveCodigo(linha)}` : `d:${chaveDescricao(linha)}`;
    const primeiro = vistos.get(chave);
    if (primeiro) apontar(linha, "duplicado", "aviso", `Repete ${primeiro.code?.trim() ? `o código ${primeiro.code.trim()}` : `"${primeiro.description}"`}.`);
    else vistos.set(chave, linha);
    if (validos.length > 1 && totalCents > 0 && linha.totalCents * 100 > totalCents * LIMITE_CONCENTRACAO_PERCENT) {
      apontar(linha, "concentracao", "aviso", `Responde por ${percentual(linha.totalCents, totalCents).toLocaleString("pt-BR")}% do total.`);
    }
  }
  return achadas;
}
