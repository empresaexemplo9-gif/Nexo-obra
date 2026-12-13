// Exportação do orçamento para Excel: Sintético, Analítico, Curva ABC e Resumo.
// Os valores saem como número (reais com duas casas), nunca como texto — a planilha soma.
import ExcelJS from "exceljs";

import { curvaAbc, resumoPorTipo, ROTULO_TIPO_DE_CUSTO } from "@/lib/orcamento-analise";
import { PARCELAS_BDI, tributosBdi, type ComposicaoBdi } from "@/lib/orcamento-bdi";
import type { ItemResposta } from "@/lib/server/orcamento";

export type OrcamentoParaExportar = {
  code: string; version: number; projectName: string | null; organizationName: string; statusLabel: string;
  bdiPercent: number; marginPercent: number; bdiBreakdown: ComposicaoBdi | null;
};

const MOEDA = "#,##0.00";
const QUANTIDADE = "#,##0.####";
const PERCENTUAL = '0.00"%"';
/** Centavos inteiros → reais. A divisão por 100 acontece só aqui, na borda. */
const reais = (cents: number) => cents / 100;

function cabecalho(sheet: ExcelJS.Worksheet, colunas: { titulo: string; largura: number; formato?: string }[]) {
  sheet.columns = colunas.map((coluna) => ({ header: coluna.titulo, width: coluna.largura, style: coluna.formato ? { numFmt: coluna.formato } : {} }));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

export async function exportarOrcamentoXlsx(orcamento: OrcamentoParaExportar, linhas: readonly ItemResposta[]) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "DRAP Backoffice";
  const itens = linhas.filter((linha) => linha.kind === "item");
  const totalCents = itens.reduce((soma, linha) => soma + linha.totalCents, 0);
  const custoCents = itens.reduce((soma, linha) => soma + linha.costTotalCents, 0);
  const parte = (cents: number) => totalCents > 0 ? Math.round((cents / totalCents) * 10000) / 100 : 0;

  // ── Sintético: etapas com subtotal ──
  const sintetico = workbook.addWorksheet("Sintético");
  cabecalho(sintetico, [{ titulo: "Etapa", largura: 48 }, { titulo: "Itens", largura: 8 }, { titulo: "Custo (R$)", largura: 16, formato: MOEDA }, { titulo: "Preço total (R$)", largura: 18, formato: MOEDA }, { titulo: "% do total", largura: 12, formato: PERCENTUAL }]);
  for (const grupo of linhas.filter((linha) => linha.kind === "group")) {
    sintetico.addRow([grupo.description, grupo.itemCount ?? 0, reais(grupo.costSubtotalCents ?? 0), reais(grupo.subtotalCents ?? 0), parte(grupo.subtotalCents ?? 0)]);
  }
  const soltos = itens.filter((linha) => linha.parentItemId === null);
  if (soltos.length) {
    const soma = (campo: "totalCents" | "costTotalCents") => soltos.reduce((total, linha) => total + linha[campo], 0);
    sintetico.addRow(["Sem etapa", soltos.length, reais(soma("costTotalCents")), reais(soma("totalCents")), parte(soma("totalCents"))]);
  }
  sintetico.addRow(["Total", itens.length, reais(custoCents), reais(totalCents), totalCents > 0 ? 100 : 0]).font = { bold: true };

  // ── Analítico: todos os itens ──
  const analitico = workbook.addWorksheet("Analítico");
  cabecalho(analitico, [
    { titulo: "Etapa", largura: 28 }, { titulo: "Código", largura: 14 }, { titulo: "Descrição", largura: 52 }, { titulo: "Tipo", largura: 14 }, { titulo: "Un.", largura: 8 },
    { titulo: "Qtd.", largura: 12, formato: QUANTIDADE }, { titulo: "Custo unit. (R$)", largura: 16, formato: MOEDA }, { titulo: "Preço unit. (R$)", largura: 16, formato: MOEDA },
    { titulo: "Total (R$)", largura: 16, formato: MOEDA }, { titulo: "Memória de cálculo", largura: 44 },
  ]);
  const etapas = new Map(linhas.filter((linha) => linha.kind === "group").map((linha) => [linha.id, linha.description]));
  for (const linha of linhas) {
    if (linha.kind === "group") {
      const row = analitico.addRow([linha.description, null, null, null, null, null, null, null, reais(linha.subtotalCents ?? 0), null]);
      row.font = { bold: true };
      continue;
    }
    analitico.addRow([
      linha.parentItemId ? etapas.get(linha.parentItemId) ?? "" : "", linha.code ?? "", linha.description, ROTULO_TIPO_DE_CUSTO[linha.costType], linha.unit,
      linha.quantity, reais(linha.unitCostCents), reais(linha.unitPriceCents), reais(linha.totalCents), linha.calcMemory,
    ]);
  }
  analitico.addRow(["Total", null, null, null, null, null, null, null, reais(totalCents), null]).font = { bold: true };

  // ── Curva ABC ──
  const abc = curvaAbc(linhas);
  const curva = workbook.addWorksheet("Curva ABC");
  cabecalho(curva, [
    { titulo: "Posição", largura: 9 }, { titulo: "Código", largura: 14 }, { titulo: "Descrição", largura: 52 }, { titulo: "Un.", largura: 8 }, { titulo: "Qtd.", largura: 12, formato: QUANTIDADE },
    { titulo: "Total (R$)", largura: 16, formato: MOEDA }, { titulo: "% do total", largura: 12, formato: PERCENTUAL }, { titulo: "% acumulado", largura: 13, formato: PERCENTUAL }, { titulo: "Classe", largura: 8 },
  ]);
  abc.linhas.forEach((linha, indice) => curva.addRow([indice + 1, linha.code ?? "", linha.description, linha.unit, linha.quantity, reais(linha.totalCents), linha.sharePercent, linha.cumulativePercent, linha.classe]));

  // ── Resumo ──
  const resumo = workbook.addWorksheet("Resumo");
  resumo.columns = [{ width: 38 }, { width: 20 }];
  const texto = (rotulo: string, valor: string) => resumo.addRow([rotulo, valor]);
  const numero = (rotulo: string, valor: number, formato: string) => { const row = resumo.addRow([rotulo, valor]); row.getCell(2).numFmt = formato; return row; };
  const titulo = (rotulo: string) => { resumo.addRow([]); resumo.addRow([rotulo]).font = { bold: true }; };
  resumo.addRow([`Orçamento ${orcamento.code} · versão ${orcamento.version}`]).font = { bold: true, size: 14 };
  texto("Empresa", orcamento.organizationName);
  texto("Projeto ou obra", orcamento.projectName ?? "");
  texto("Situação", orcamento.statusLabel);
  titulo("Valores");
  numero("Custo direto (R$)", reais(custoCents), MOEDA);
  numero("BDI (%)", orcamento.bdiPercent, PERCENTUAL);
  numero("Margem (%)", orcamento.marginPercent, PERCENTUAL);
  numero("Diferença entre preço e custo (R$)", reais(totalCents - custoCents), MOEDA);
  numero("Total (R$)", reais(totalCents), MOEDA).font = { bold: true };
  titulo("Composição do BDI (Acórdão TCU 2622/2013)");
  if (orcamento.bdiBreakdown) {
    for (const parcela of PARCELAS_BDI) numero(`${parcela.rotulo} (${parcela.sigla}) (%)`, orcamento.bdiBreakdown[parcela.campo], PERCENTUAL);
    numero("Tributos somados (I) (%)", Math.round(tributosBdi(orcamento.bdiBreakdown) * 100) / 100, PERCENTUAL);
  } else resumo.addRow(["Percentual informado direto, sem composição."]);
  titulo("Por tipo de custo");
  const tipos = resumoPorTipo(linhas);
  resumo.addRow(["Tipo", "Total (R$)", "% do total", "Custo (R$)", "Itens"]).font = { bold: true };
  resumo.getColumn(3).width = 12; resumo.getColumn(4).width = 16; resumo.getColumn(5).width = 8;
  for (const tipo of tipos.tipos) {
    const row = resumo.addRow([tipo.label, reais(tipo.totalCents), tipo.sharePercent, reais(tipo.costCents), tipo.count]);
    row.getCell(2).numFmt = MOEDA; row.getCell(3).numFmt = PERCENTUAL; row.getCell(4).numFmt = MOEDA;
  }
  return workbook.xlsx.writeBuffer();
}
