// Caminho crítico (CPM) do cronograma. Puro: recebe tarefas com duração em dias úteis e
// uma predecessora, devolve início e fim mais cedo e mais tarde, folga e o que é crítico.
// Dias são AAAA-MM-DD. O calendário trabalha de segunda a sexta, menos os feriados dados.

export type Calendario = { feriados?: Iterable<string> };

const DIA_MS = 86_400_000;
const numeroDoDia = (dia: string) => Math.round(Date.parse(`${dia}T00:00:00Z`) / DIA_MS);
const diaDoNumero = (numero: number) => new Date(numero * DIA_MS).toISOString().slice(0, 10);

function feriadosDe(calendario?: Calendario) {
  return calendario?.feriados instanceof Set ? calendario.feriados as Set<string> : new Set(calendario?.feriados ?? []);
}

export function ehDiaUtil(dia: string, calendario?: Calendario) {
  const semana = new Date(`${dia}T00:00:00Z`).getUTCDay();
  return semana !== 0 && semana !== 6 && !feriadosDe(calendario).has(dia);
}

/** O próprio dia, se for útil; senão, o próximo dia útil. */
export function proximoDiaUtil(dia: string, calendario?: Calendario) {
  const feriados = { feriados: feriadosDe(calendario) };
  let numero = numeroDoDia(dia);
  // Um calendário inteiro de feriados não pode travar a conta.
  for (let passo = 0; passo < 3700 && !ehDiaUtil(diaDoNumero(numero), feriados); passo += 1) numero += 1;
  return diaDoNumero(numero);
}

/**
 * Soma N dias úteis a uma data. Parte do primeiro dia útil a contar da data; N = 0 devolve
 * esse dia. Sexta + 1 = segunda.
 */
export function somarDiasUteis(dia: string, dias: number, calendario?: Calendario) {
  const feriados = { feriados: feriadosDe(calendario) };
  let atual = proximoDiaUtil(dia, feriados);
  for (let faltam = Math.max(0, Math.floor(dias)); faltam > 0; faltam -= 1) {
    atual = proximoDiaUtil(diaDoNumero(numeroDoDia(atual) + 1), feriados);
  }
  return atual;
}

/** Quantos dias úteis há entre duas datas, contando as duas. */
export function diasUteisEntre(inicio: string, fim: string, calendario?: Calendario) {
  const feriados = { feriados: feriadosDe(calendario) };
  let total = 0;
  for (let numero = numeroDoDia(inicio), ultimo = numeroDoDia(fim); numero <= ultimo; numero += 1) {
    if (ehDiaUtil(diaDoNumero(numero), feriados)) total += 1;
  }
  return total;
}

/** Dia (AAAA-MM-DD) de um instante ISO no fuso informado. Data pura passa direto. */
export function diaDoInstante(valor: string | null | undefined, timeZone?: string): string | null {
  if (!valor) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) return valor;
  const instante = Date.parse(valor);
  if (!Number.isFinite(instante)) return null;
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instante));
  } catch {
    return new Date(instante).toISOString().slice(0, 10);
  }
}

export type OrigemDaDuracao = "datas" | "estimativa" | "minimo";

/**
 * Duração em dias úteis: das datas de início e prazo quando as duas existem; senão, da
 * estimativa (8 h por dia); sem nenhuma das duas, 1 dia — o mínimo, declarado como tal.
 */
export function duracaoDaTarefa(tarefa: { startDay: string | null; dueDay: string | null; estimatedMinutes: number }, calendario?: Calendario): { days: number; source: OrigemDaDuracao } {
  if (tarefa.startDay && tarefa.dueDay && tarefa.dueDay >= tarefa.startDay) {
    return { days: Math.max(1, diasUteisEntre(tarefa.startDay, tarefa.dueDay, calendario)), source: "datas" };
  }
  if (tarefa.estimatedMinutes > 0) return { days: Math.max(1, Math.ceil(tarefa.estimatedMinutes / 480)), source: "estimativa" };
  return { days: 1, source: "minimo" };
}

export type TarefaCpm = {
  id: string;
  /** Predecessora única (término → início). Fora da lista, é ignorada. */
  predecessorId: string | null;
  /** Duração em dias úteis. Zero é marco. */
  durationDays: number;
  /** A tarefa não começa antes deste dia. */
  notBefore?: string | null;
};

export type ResultadoDaTarefa = {
  id: string;
  durationDays: number;
  earlyStart: string;
  earlyFinish: string;
  lateStart: string;
  lateFinish: string;
  /** Folga total em dias úteis: quanto a tarefa pode atrasar sem mover o término. */
  slackDays: number;
  critical: boolean;
};

export type ResultadoCpm = {
  tasks: Map<string, ResultadoDaTarefa>;
  /** Primeiro dia útil do projeto. */
  start: string | null;
  /** Último dia de trabalho do projeto. */
  finish: string | null;
  durationDays: number;
  /** Tarefas presas em ciclo de dependência: ficam fora do cálculo. */
  cycle: string[];
};

/**
 * CPM com uma predecessora por tarefa. As contas são feitas em índices de dia útil a partir
 * do início do projeto: ES = maior entre o fim da predecessora e a restrição de data;
 * EF = ES + duração; na volta, LF = menor LS das sucessoras (ou o fim do projeto) e
 * folga = LS − ES. Crítica é a tarefa de folga zero.
 */
export function calcularCpm(tarefas: TarefaCpm[], opcoes: { start?: string | null; calendario?: Calendario } = {}): ResultadoCpm {
  const calendario = { feriados: feriadosDe(opcoes.calendario) };
  const porId = new Map(tarefas.map((tarefa) => [tarefa.id, tarefa]));
  const predecessora = (tarefa: TarefaCpm) => tarefa.predecessorId && tarefa.predecessorId !== tarefa.id && porId.has(tarefa.predecessorId) ? tarefa.predecessorId : null;

  // Ordem topológica (Kahn). O que sobra sem ordem está em ciclo, ou depende de um ciclo.
  const sucessoras = new Map<string, string[]>();
  const pendentes = new Map<string, number>();
  for (const tarefa of tarefas) {
    const anterior = tarefa.predecessorId === tarefa.id ? tarefa.id : predecessora(tarefa);
    pendentes.set(tarefa.id, anterior ? 1 : 0);
    if (anterior) sucessoras.set(anterior, [...(sucessoras.get(anterior) ?? []), tarefa.id]);
  }
  const ordem: string[] = [];
  const fila = tarefas.filter((tarefa) => pendentes.get(tarefa.id) === 0).map((tarefa) => tarefa.id);
  while (fila.length) {
    const id = fila.shift()!;
    ordem.push(id);
    for (const seguinte of sucessoras.get(id) ?? []) {
      pendentes.set(seguinte, 0);
      fila.push(seguinte);
    }
  }
  const naOrdem = new Set(ordem);
  const cycle = tarefas.filter((tarefa) => !naOrdem.has(tarefa.id)).map((tarefa) => tarefa.id);
  if (!ordem.length) return { tasks: new Map(), start: null, finish: null, durationDays: 0, cycle };

  const restricoes = ordem.map((id) => porId.get(id)!.notBefore).filter((dia): dia is string => Boolean(dia)).sort();
  const start = proximoDiaUtil(opcoes.start ?? restricoes[0] ?? new Date().toISOString().slice(0, 10), calendario);

  // Índice → data, calculado uma vez e reaproveitado.
  const datas: string[] = [start];
  const dataDoIndice = (indice: number) => {
    while (datas.length <= indice) datas.push(somarDiasUteis(datas[datas.length - 1], 1, calendario));
    return datas[Math.max(0, indice)];
  };
  const indiceDoDia = (dia: string) => (dia <= start ? 0 : diasUteisEntre(start, proximoDiaUtil(dia, calendario), calendario) - 1);

  const duracao = (id: string) => Math.max(0, Math.floor(porId.get(id)!.durationDays));
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const id of ordem) {
    const tarefa = porId.get(id)!;
    const anterior = predecessora(tarefa);
    const inicio = Math.max(anterior ? ef.get(anterior)! : 0, tarefa.notBefore ? indiceDoDia(tarefa.notBefore) : 0);
    es.set(id, inicio);
    ef.set(id, inicio + duracao(id));
  }
  const fim = Math.max(...ordem.map((id) => ef.get(id)!));
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  for (const id of [...ordem].reverse()) {
    const seguintes = (sucessoras.get(id) ?? []).filter((seguinte) => naOrdem.has(seguinte));
    const termino = seguintes.length ? Math.min(...seguintes.map((seguinte) => ls.get(seguinte)!)) : fim;
    lf.set(id, termino);
    ls.set(id, termino - duracao(id));
  }

  // O fim é o último dia trabalhado: índice (início + duração − 1). Marco termina no dia em que começa.
  const ultimoDia = (inicio: number, dias: number) => dataDoIndice(inicio + Math.max(0, dias - 1));
  const tasks = new Map<string, ResultadoDaTarefa>();
  for (const id of ordem) {
    const dias = duracao(id);
    const folga = ls.get(id)! - es.get(id)!;
    tasks.set(id, {
      id, durationDays: dias,
      earlyStart: dataDoIndice(es.get(id)!), earlyFinish: ultimoDia(es.get(id)!, dias),
      lateStart: dataDoIndice(ls.get(id)!), lateFinish: ultimoDia(ls.get(id)!, dias),
      slackDays: folga, critical: folga === 0,
    });
  }
  return { tasks, start, finish: ultimoDia(Math.max(0, fim - 1), 1), durationDays: fim, cycle };
}

export type TarefaDoCronograma = {
  id: string; projectId: string; parentTaskId: string | null;
  startsAt: string | null; dueAt: string | null; estimatedMinutes: number;
};

export type CpmDaTarefa = {
  critical: boolean; slackDays: number | null; earlyStart: string | null; earlyFinish: string | null;
  lateStart: string | null; lateFinish: string | null; durationDays: number; durationSource: OrigemDaDuracao; inCycle: boolean;
};

export type CpmDoProjeto = { projectId: string; start: string | null; finish: string | null; durationDays: number; criticalCount: number; hasCycle: boolean };

/**
 * CPM de uma lista de tarefas de vários projetos: cada projeto é uma rede própria. A data de
 * início da tarefa, quando existe, entra como "não começa antes de".
 */
export function cpmPorProjeto(tarefas: TarefaDoCronograma[], opcoes: { timeZone?: string; calendario?: Calendario } = {}) {
  const calendario = { feriados: feriadosDe(opcoes.calendario) };
  const porProjeto = new Map<string, TarefaDoCronograma[]>();
  for (const tarefa of tarefas) porProjeto.set(tarefa.projectId, [...(porProjeto.get(tarefa.projectId) ?? []), tarefa]);
  const tasks = new Map<string, CpmDaTarefa>();
  const projects = new Map<string, CpmDoProjeto>();
  for (const [projectId, lista] of porProjeto) {
    const duracoes = new Map(lista.map((tarefa) => {
      const startDay = diaDoInstante(tarefa.startsAt, opcoes.timeZone);
      const dueDay = diaDoInstante(tarefa.dueAt, opcoes.timeZone);
      return [tarefa.id, { startDay, ...duracaoDaTarefa({ startDay, dueDay, estimatedMinutes: Number(tarefa.estimatedMinutes) || 0 }, calendario) }];
    }));
    const resultado = calcularCpm(lista.map((tarefa) => ({
      id: tarefa.id, predecessorId: tarefa.parentTaskId,
      durationDays: duracoes.get(tarefa.id)!.days, notBefore: duracoes.get(tarefa.id)!.startDay,
    })), { calendario });
    let criticalCount = 0;
    for (const tarefa of lista) {
      const calculada = resultado.tasks.get(tarefa.id);
      const duracao = duracoes.get(tarefa.id)!;
      if (calculada?.critical) criticalCount += 1;
      tasks.set(tarefa.id, {
        critical: calculada?.critical ?? false, slackDays: calculada?.slackDays ?? null,
        earlyStart: calculada?.earlyStart ?? null, earlyFinish: calculada?.earlyFinish ?? null,
        lateStart: calculada?.lateStart ?? null, lateFinish: calculada?.lateFinish ?? null,
        durationDays: duracao.days, durationSource: duracao.source, inCycle: !calculada,
      });
    }
    projects.set(projectId, { projectId, start: resultado.start, finish: resultado.finish, durationDays: resultado.durationDays, criticalCount, hasCycle: resultado.cycle.length > 0 });
  }
  return { tasks, projects };
}
