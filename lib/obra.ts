// Regras de cálculo das etapas e medições da obra. Tudo aqui é puro: recebe o que está no
// banco e devolve números. Datas são dias no formato AAAA-MM-DD; dinheiro, centavos.

export type EtapaCalculo = {
  id: string;
  kind: "stage" | "milestone";
  plannedStart: string | null;
  plannedEnd: string | null;
  plannedCents: number;
};

export type MedicaoCalculo = { stageId: string; measuredOn: string; percent: number };

const DIA_MS = 86_400_000;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

export function diaValido(valor: string | null | undefined): valor is string {
  if (!valor || !DIA.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00Z`);
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === valor;
}

const numeroDoDia = (dia: string) => Math.round(Date.parse(`${dia}T00:00:00Z`) / DIA_MS);
const diaDoNumero = (numero: number) => new Date(numero * DIA_MS).toISOString().slice(0, 10);
const arredondar = (valor: number, casas = 2) => Math.round(valor * 10 ** casas) / 10 ** casas;

export function diasEntre(inicio: string, fim: string) {
  return numeroDoDia(fim) - numeroDoDia(inicio);
}

export function somarDias(dia: string, dias: number) {
  return diaDoNumero(numeroDoDia(dia) + dias);
}

/** Percentual executado de cada etapa: soma dos incrementos medidos, limitada a 100. */
export function percentualPorEtapa(medicoes: MedicaoCalculo[]) {
  const soma = new Map<string, number>();
  for (const medicao of medicoes) soma.set(medicao.stageId, (soma.get(medicao.stageId) ?? 0) + medicao.percent);
  for (const [id, valor] of soma) soma.set(id, Math.min(100, arredondar(valor)));
  return soma;
}

/**
 * Peso de cada etapa no avanço da obra: o valor previsto. Quando nenhuma etapa tem valor,
 * todas pesam igual. Marco não pesa: é uma data, não um serviço.
 */
export function pesosDasEtapas(etapas: EtapaCalculo[]) {
  const servicos = etapas.filter((etapa) => etapa.kind === "stage");
  const comValor = servicos.some((etapa) => etapa.plannedCents > 0);
  return new Map(servicos.map((etapa) => [etapa.id, comValor ? Math.max(0, etapa.plannedCents) : 1]));
}

/** Avanço físico da obra, de 0 a 100, com duas casas. */
export function avancoFisico(etapas: EtapaCalculo[], medicoes: MedicaoCalculo[]) {
  const pesos = pesosDasEtapas(etapas);
  const executado = percentualPorEtapa(medicoes);
  let total = 0;
  let feito = 0;
  for (const [id, peso] of pesos) {
    total += peso;
    feito += peso * (executado.get(id) ?? 0);
  }
  return total > 0 ? arredondar(feito / total) : 0;
}

/** Valor medido: valor previsto da etapa × percentual executado. */
export function valorMedido(plannedCents: number, percent: number) {
  return Math.round(plannedCents * Math.min(100, Math.max(0, percent)) / 100);
}

export type SituacaoDaEtapa = "sem_datas" | "nao_iniciada" | "no_prazo" | "atrasada" | "adiantada" | "concluida";

/**
 * Desvio de prazo: quanto da etapa deveria estar executado hoje (linear entre início e fim
 * previstos) contra o que foi medido. Negativo é atraso. Sem data não há desvio a declarar.
 */
export function desvioDaEtapa(etapa: EtapaCalculo, executado: number, hoje: string): { expectedPercent: number | null; deviationPercent: number | null; situacao: SituacaoDaEtapa } {
  const fim = diaValido(etapa.plannedEnd) ? etapa.plannedEnd : null;
  const inicio = etapa.kind === "milestone" ? fim : diaValido(etapa.plannedStart) ? etapa.plannedStart : null;
  if (executado >= 100) {
    return { expectedPercent: inicio && fim ? previstoNoDia(inicio, fim, hoje) : null, deviationPercent: inicio && fim ? arredondar(100 - previstoNoDia(inicio, fim, hoje)) : null, situacao: "concluida" };
  }
  if (!inicio || !fim) return { expectedPercent: null, deviationPercent: null, situacao: "sem_datas" };
  const esperado = previstoNoDia(inicio, fim, hoje);
  const desvio = arredondar(executado - esperado);
  const situacao: SituacaoDaEtapa = desvio < 0 ? "atrasada" : desvio > 0 ? "adiantada" : esperado === 0 ? "nao_iniciada" : "no_prazo";
  return { expectedPercent: esperado, deviationPercent: desvio, situacao };
}

/** Percentual previsto até o fim do dia `hoje`, contando o dia de início e o de fim. */
export function previstoNoDia(inicio: string, fim: string, hoje: string) {
  if (hoje < inicio) return 0;
  if (hoje >= fim) return 100;
  const total = diasEntre(inicio, fim) + 1;
  return arredondar((diasEntre(inicio, hoje) + 1) / total * 100);
}

export type MesDoCronograma = {
  month: string;
  /** Centavos previstos e medidos no mês. Zero quando nenhuma etapa tem valor. */
  plannedCents: number;
  actualCents: number;
  plannedCumCents: number;
  /** Nulo nos meses depois de hoje: o futuro não tem realizado. */
  actualCumCents: number | null;
  plannedPercent: number;
  actualPercent: number;
  plannedCumPercent: number;
  actualCumPercent: number | null;
};

export type CronogramaFisicoFinanceiro = {
  months: MesDoCronograma[];
  /** Verdadeiro quando há valor previsto; falso quando a curva é só física (pesos iguais). */
  hasValues: boolean;
  totalPlannedCents: number;
  /** Etapas com peso e sem data prevista completa: ficam fora do previsto da curva. */
  unscheduledStages: number;
  unscheduledCents: number;
};

const mesDe = (dia: string) => dia.slice(0, 7);

function mesesEntre(primeiro: string, ultimo: string) {
  const meses: string[] = [];
  let [ano, mes] = primeiro.split("-").map(Number);
  const limite = 240;
  while (meses.length < limite) {
    const chave = `${ano}-${String(mes).padStart(2, "0")}`;
    meses.push(chave);
    if (chave >= ultimo) break;
    mes += 1;
    if (mes > 12) { mes = 1; ano += 1; }
  }
  return meses;
}

/**
 * Cronograma físico-financeiro por mês. Previsto: o peso da etapa distribuído por igual
 * entre os dias do início ao fim previstos. Realizado: o peso da etapa × o percentual
 * medido no mês. O arredondamento é feito no acumulado, para a soma dos meses fechar com
 * o valor da etapa.
 */
export function cronogramaFisicoFinanceiro(etapas: EtapaCalculo[], medicoes: MedicaoCalculo[], hoje: string): CronogramaFisicoFinanceiro {
  const pesos = pesosDasEtapas(etapas);
  const hasValues = etapas.some((etapa) => etapa.kind === "stage" && etapa.plannedCents > 0);
  const totalPeso = [...pesos.values()].reduce((soma, peso) => soma + peso, 0);
  const previsto = new Map<string, number>();
  const realizado = new Map<string, number>();
  const somar = (mapa: Map<string, number>, mes: string, valor: number) => mapa.set(mes, (mapa.get(mes) ?? 0) + valor);
  // Sem valor previsto, cada etapa pesa 1; multiplicar mantém a conta em inteiros.
  const escala = hasValues ? 1 : 1_000_000;
  let unscheduledStages = 0;
  let unscheduledCents = 0;

  for (const etapa of etapas) {
    const peso = (pesos.get(etapa.id) ?? 0) * escala;
    if (peso <= 0) continue;
    const inicio = diaValido(etapa.plannedStart) ? etapa.plannedStart : null;
    const fim = diaValido(etapa.plannedEnd) ? etapa.plannedEnd : null;
    if (!inicio || !fim || fim < inicio) {
      unscheduledStages += 1;
      if (hasValues) unscheduledCents += peso;
      continue;
    }
    const total = diasEntre(inicio, fim) + 1;
    let acumulado = 0;
    let dia = inicio;
    while (dia <= fim) {
      const [ano, mes] = dia.split("-").map(Number);
      const ultimoDoMes = new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
      const ate = ultimoDoMes < fim ? ultimoDoMes : fim;
      const novo = Math.round(peso * (diasEntre(inicio, ate) + 1) / total);
      somar(previsto, mesDe(dia), novo - acumulado);
      acumulado = novo;
      dia = somarDias(ate, 1);
    }
  }

  const porEtapa = new Map<string, MedicaoCalculo[]>();
  for (const medicao of medicoes) {
    if (!diaValido(medicao.measuredOn) || !pesos.has(medicao.stageId)) continue;
    porEtapa.set(medicao.stageId, [...(porEtapa.get(medicao.stageId) ?? []), medicao]);
  }
  for (const [id, lista] of porEtapa) {
    const peso = (pesos.get(id) ?? 0) * escala;
    let percentual = 0;
    let acumulado = 0;
    for (const medicao of [...lista].sort((a, b) => a.measuredOn.localeCompare(b.measuredOn))) {
      percentual = Math.min(100, percentual + medicao.percent);
      const novo = Math.round(peso * percentual / 100);
      somar(realizado, mesDe(medicao.measuredOn), novo - acumulado);
      acumulado = novo;
    }
  }

  const chaves = [...previsto.keys(), ...realizado.keys()].sort();
  if (!chaves.length || totalPeso <= 0) {
    return { months: [], hasValues, totalPlannedCents: hasValues ? totalPeso : 0, unscheduledStages, unscheduledCents };
  }
  const mesDeHoje = mesDe(hoje);
  const pesoTotal = totalPeso * escala;
  const percentual = (valor: number) => arredondar(valor / pesoTotal * 100, 1);
  let previstoAcumulado = 0;
  let realizadoAcumulado = 0;
  const months = mesesEntre(chaves[0], chaves[chaves.length - 1]).map((month) => {
    const p = previsto.get(month) ?? 0;
    const r = realizado.get(month) ?? 0;
    previstoAcumulado += p;
    realizadoAcumulado += r;
    const futuro = month > mesDeHoje;
    return {
      month,
      plannedCents: hasValues ? p : 0,
      actualCents: hasValues ? r : 0,
      plannedCumCents: hasValues ? previstoAcumulado : 0,
      actualCumCents: futuro ? null : hasValues ? realizadoAcumulado : 0,
      plannedPercent: percentual(p),
      actualPercent: percentual(r),
      plannedCumPercent: percentual(previstoAcumulado),
      actualCumPercent: futuro ? null : percentual(realizadoAcumulado),
    };
  });
  return { months, hasValues, totalPlannedCents: hasValues ? totalPeso : 0, unscheduledStages, unscheduledCents };
}

export type PrevisaoDeTermino =
  | { status: "sem_base"; reason: string }
  | { status: "concluida"; date: string }
  | { status: "prevista"; date: string; percentPerDay: number; measurements: number };

/**
 * Previsão simples de término pelo ritmo médio medido: avanço ganho entre a primeira e a
 * última data de medição, dividido pelos dias entre elas. O que falta é projetado nesse
 * ritmo a partir da última medição (ou de hoje, se ela já ficou para trás). Com menos de
 * duas medições em datas diferentes não há ritmo: a função diz "sem base".
 */
export function previsaoDeTermino(etapas: EtapaCalculo[], medicoes: MedicaoCalculo[], hoje: string): PrevisaoDeTermino {
  const pesos = pesosDasEtapas(etapas);
  const validas = medicoes.filter((medicao) => diaValido(medicao.measuredOn) && (pesos.get(medicao.stageId) ?? 0) > 0)
    .sort((a, b) => a.measuredOn.localeCompare(b.measuredOn));
  if (validas.length < 2) return { status: "sem_base", reason: "Sem base: é preciso ao menos duas medições para calcular o ritmo." };
  const primeira = validas[0].measuredOn;
  const ultima = validas[validas.length - 1].measuredOn;
  const atual = avancoFisico(etapas, validas);
  if (atual >= 100) return { status: "concluida", date: ultima };
  const dias = diasEntre(primeira, ultima);
  if (dias <= 0) return { status: "sem_base", reason: "Sem base: as medições são todas do mesmo dia." };
  const noPrimeiroDia = avancoFisico(etapas, validas.filter((medicao) => medicao.measuredOn === primeira));
  const ritmo = (atual - noPrimeiroDia) / dias;
  if (!(ritmo > 0)) return { status: "sem_base", reason: "Sem base: não houve avanço entre as medições." };
  const base = ultima > hoje ? ultima : hoje;
  return { status: "prevista", date: somarDias(base, Math.ceil((100 - atual) / ritmo)), percentPerDay: arredondar(ritmo, 3), measurements: validas.length };
}
