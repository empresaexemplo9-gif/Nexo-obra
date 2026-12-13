// Painel gerencial: indicadores e alertas calculados dos registros reais da empresa.
//
// Função pura. Quem chama entrega as linhas que a pessoa tem permissão de ler (bloco sem
// permissão chega `null` e sai `null`), e daqui saem os números, a série mensal e os
// alertas. Cada alerta aponta o registro de origem — nada é afirmado sem dizer de onde veio.
// Datas entram como dia civil "AAAA-MM-DD", já no fuso da empresa.

export type PainelProjeto = {
  id: string; code: string; name: string; kind: string; status: string;
  progressPercent: number; startDate: string | null; targetDate: string | null;
  budgetCents: number; ownerMemberId: string | null;
};
export type PainelTarefa = {
  id: string; title: string; status: string; priority: string; projectId: string | null;
  assigneeMemberId: string | null; dueDay: string | null; completedDay: string | null;
};
export type PainelOportunidade = {
  id: string; title: string; stage: string; valueCents: number; probabilityPercent: number;
  ownerMemberId: string | null; createdDay: string | null; updatedDay: string | null; nextActionDay: string | null;
};
export type PainelProposta = {
  id: string; code: string; title: string; status: string; totalCents: number; projectId: string | null;
  sentDay: string | null; acceptedDay: string | null; validUntilDay: string | null; viewed: boolean;
};
export type PainelOrcamento = {
  id: string; code: string; version: number; projectId: string | null; status: string;
  directCostCents: number; totalCents: number; approvedDay: string | null;
};
export type PainelCompra = {
  id: string; number: number; title: string; projectId: string | null; status: string;
  purchasedTotalCents: number | null; orderedDay: string | null; expectedDeliveryDay: string | null; neededBy: string | null;
};
export type PainelCobranca = {
  id: string; projectId: string; status: string; amountCents: number; dueDay: string; createdDay: string | null; description: string;
};

export type PainelEntrada = {
  hoje: string; desde: string; ate: string;
  filtro?: { projectId?: string | null; memberId?: string | null };
  projetos: PainelProjeto[] | null;
  tarefas: PainelTarefa[] | null;
  oportunidades: PainelOportunidade[] | null;
  propostas: PainelProposta[] | null;
  orcamentos: PainelOrcamento[] | null;
  compras: PainelCompra[] | null;
  cobrancas: PainelCobranca[] | null;
};

export type Severidade = "critico" | "atencao" | "info";
export type PainelAlerta = {
  id: string; severidade: Severidade; titulo: string; detalhe: string;
  /** Módulo da plataforma onde o registro é tratado. */
  modulo: "projects" | "tasks" | "crm" | "proposals" | "budgets" | "purchases" | "finance";
  entidadeId: string;
  /** De onde o número saiu, em palavras: a pessoa confere na origem. */
  origem: string;
};

const COMPRA_COMPROMETIDA = ["comprado", "em_entrega", "entregue"];
const COBRANCA_PAGA = ["paid", "paga", "received", "recebida", "confirmed"];
const COBRANCA_FORA = ["failed", "cancelled", "canceled", "cancelada", "refunded"];
const ETAPAS_ENCERRADAS = ["won", "lost"];

const diaMs = 86_400_000;
const emMs = (dia: string) => Date.parse(`${dia}T00:00:00Z`);
/** Dias corridos de `a` até `b` (positivo quando `b` é depois). */
export function diasEntre(a: string, b: string): number {
  return Math.round((emMs(b) - emMs(a)) / diaMs);
}
const noPeriodo = (dia: string | null, desde: string, ate: string) => dia !== null && dia >= desde && dia <= ate;
const soma = (valores: number[]) => valores.reduce((total, valor) => total + valor, 0);
/** Percentual inteiro, ou `null` quando não há base: zero dividido por zero não é 0%. */
export function percentual(parte: number, todo: number): number | null {
  return todo > 0 ? Math.round((parte / todo) * 100) : null;
}

/**
 * Avanço que a obra deveria ter hoje se andasse em ritmo constante entre início e prazo.
 * Sem as duas datas não há previsão: devolve `null` em vez de supor.
 */
export function avancoEsperado(inicio: string | null, prazo: string | null, hoje: string): number | null {
  if (!inicio || !prazo || prazo <= inicio) return null;
  if (hoje <= inicio) return 0;
  if (hoje >= prazo) return 100;
  return Math.round((diasEntre(inicio, hoje) / diasEntre(inicio, prazo)) * 100);
}

function meses(desde: string, ate: string): string[] {
  const lista: string[] = [];
  let [ano, mes] = desde.slice(0, 7).split("-").map(Number);
  const fim = ate.slice(0, 7);
  for (let guarda = 0; guarda < 36; guarda += 1) {
    const chave = `${ano}-${String(mes).padStart(2, "0")}`;
    if (chave > fim) break;
    lista.push(chave);
    mes += 1;
    if (mes > 12) { mes = 1; ano += 1; }
  }
  return lista;
}

export function montarPainel(entrada: PainelEntrada) {
  const { hoje, desde, ate } = entrada;
  const projetoFiltro = entrada.filtro?.projectId || null;
  const membroFiltro = entrada.filtro?.memberId || null;
  const doProjeto = <T extends { projectId: string | null }>(linhas: T[] | null) =>
    linhas === null ? null : projetoFiltro ? linhas.filter((linha) => linha.projectId === projetoFiltro) : linhas;

  const projetos = entrada.projetos === null ? null : entrada.projetos
    .filter((projeto) => !projetoFiltro || projeto.id === projetoFiltro)
    .filter((projeto) => !membroFiltro || projeto.ownerMemberId === membroFiltro);
  const tarefas = doProjeto(entrada.tarefas)?.filter((tarefa) => !membroFiltro || tarefa.assigneeMemberId === membroFiltro) ?? null;
  // Oportunidade ainda não tem obra: o filtro por obra não se aplica, o de responsável sim.
  const oportunidades = entrada.oportunidades === null ? null
    : entrada.oportunidades.filter((item) => !membroFiltro || item.ownerMemberId === membroFiltro);
  const propostas = doProjeto(entrada.propostas);
  const orcamentos = doProjeto(entrada.orcamentos);
  const compras = doProjeto(entrada.compras);
  const cobrancas = entrada.cobrancas === null ? null
    : projetoFiltro ? entrada.cobrancas.filter((item) => item.projectId === projetoFiltro) : entrada.cobrancas;

  const alertas: PainelAlerta[] = [];
  const nomeDoProjeto = new Map((entrada.projetos ?? []).map((projeto) => [projeto.id, `${projeto.code} · ${projeto.name}`]));

  // ---- Projetos e obras
  let blocoProjetos = null;
  if (projetos) {
    const ativos = projetos.filter((projeto) => projeto.status === "active");
    const atrasados = ativos.filter((projeto) => projeto.targetDate !== null && projeto.targetDate < hoje && projeto.progressPercent < 100);
    const emRitmo: { id: string; nome: string; esperado: number; executado: number; desvio: number; prazo: string | null }[] = [];
    for (const projeto of ativos) {
      const esperado = avancoEsperado(projeto.startDate, projeto.targetDate, hoje);
      if (esperado === null) continue;
      emRitmo.push({ id: projeto.id, nome: `${projeto.code} · ${projeto.name}`, esperado, executado: projeto.progressPercent, desvio: projeto.progressPercent - esperado, prazo: projeto.targetDate });
    }
    for (const projeto of atrasados) {
      alertas.push({
        id: `obra-atrasada:${projeto.id}`, severidade: "critico", modulo: "projects", entidadeId: projeto.id,
        titulo: `${projeto.name} passou do prazo`,
        detalhe: `Prazo em ${dataBr(projeto.targetDate!)}, há ${diasEntre(projeto.targetDate!, hoje)} dia(s), com ${projeto.progressPercent}% executado.`,
        origem: "Prazo e avanço do cadastro da obra",
      });
    }
    for (const item of emRitmo) {
      if (item.desvio > -15 || atrasados.some((projeto) => projeto.id === item.id)) continue;
      alertas.push({
        id: `obra-ritmo:${item.id}`, severidade: "atencao", modulo: "projects", entidadeId: item.id,
        titulo: `${item.nome.split(" · ")[1] ?? item.nome} está abaixo do ritmo`,
        detalhe: `Pelo tempo decorrido deveria estar em ${item.esperado}% e está em ${item.executado}%. Mantido o ritmo, o prazo de ${dataBr(item.prazo!)} não fecha.`,
        origem: "Datas de início e prazo da obra, em ritmo constante, contra o avanço registrado",
      });
    }
    blocoProjetos = {
      total: projetos.length,
      ativos: ativos.length,
      obrasAtivas: ativos.filter((projeto) => projeto.kind === "work").length,
      emPausa: projetos.filter((projeto) => projeto.status === "on_hold").length,
      concluidos: projetos.filter((projeto) => projeto.status === "completed").length,
      atrasados: atrasados.length,
      avancoMedio: ativos.length ? Math.round(soma(ativos.map((projeto) => projeto.progressPercent)) / ativos.length) : null,
      semPrazo: ativos.filter((projeto) => !projeto.targetDate).length,
      ritmo: emRitmo.sort((a, b) => a.desvio - b.desvio).slice(0, 8),
    };
  }

  // ---- Tarefas
  let blocoTarefas = null;
  if (tarefas) {
    const abertas = tarefas.filter((tarefa) => tarefa.status !== "done");
    const vencidas = abertas.filter((tarefa) => tarefa.dueDay !== null && tarefa.dueDay < hoje);
    const em7 = new Date(emMs(hoje) + 7 * diaMs).toISOString().slice(0, 10);
    const concluidas = tarefas.filter((tarefa) => tarefa.status === "done" && noPeriodo(tarefa.completedDay, desde, ate));
    const comPrazo = concluidas.filter((tarefa) => tarefa.dueDay !== null);
    const noPrazo = comPrazo.filter((tarefa) => tarefa.completedDay! <= tarefa.dueDay!);
    const urgentesVencidas = vencidas.filter((tarefa) => tarefa.priority === "high" || tarefa.priority === "urgent" || tarefa.status === "blocked");
    for (const tarefa of urgentesVencidas.slice(0, 6)) {
      alertas.push({
        id: `tarefa-vencida:${tarefa.id}`, severidade: tarefa.status === "blocked" ? "critico" : "atencao", modulo: "tasks", entidadeId: tarefa.id,
        titulo: `${tarefa.status === "blocked" ? "Tarefa bloqueada e vencida" : "Tarefa prioritária vencida"}: ${tarefa.title}`,
        detalhe: `${tarefa.projectId ? nomeDoProjeto.get(tarefa.projectId) ?? "Projeto" : "Sem projeto"} · venceu em ${dataBr(tarefa.dueDay!)}.`,
        origem: "Prazo e prioridade da tarefa",
      });
    }
    blocoTarefas = {
      abertas: abertas.length,
      vencidas: vencidas.length,
      bloqueadas: abertas.filter((tarefa) => tarefa.status === "blocked").length,
      vencemEm7Dias: abertas.filter((tarefa) => tarefa.dueDay !== null && tarefa.dueDay >= hoje && tarefa.dueDay <= em7).length,
      semResponsavel: abertas.filter((tarefa) => !tarefa.assigneeMemberId).length,
      concluidasNoPeriodo: concluidas.length,
      // Só entram as concluídas que tinham prazo: sem prazo não há "no prazo".
      pontualidade: percentual(noPrazo.length, comPrazo.length),
    };
  }

  // ---- Comercial
  let blocoComercial = null;
  if (oportunidades) {
    const abertas = oportunidades.filter((item) => !ETAPAS_ENCERRADAS.includes(item.stage));
    const ganhas = oportunidades.filter((item) => item.stage === "won" && noPeriodo(item.updatedDay, desde, ate));
    const perdidas = oportunidades.filter((item) => item.stage === "lost" && noPeriodo(item.updatedDay, desde, ate));
    const paradas = abertas.filter((item) => item.nextActionDay !== null && item.nextActionDay < hoje);
    for (const item of paradas.slice(0, 4)) {
      alertas.push({
        id: `oportunidade-parada:${item.id}`, severidade: "atencao", modulo: "crm", entidadeId: item.id,
        titulo: `Contato atrasado: ${item.title}`,
        detalhe: `O próximo contato estava marcado para ${dataBr(item.nextActionDay!)}, há ${diasEntre(item.nextActionDay!, hoje)} dia(s).`,
        origem: "Próxima ação da oportunidade no CRM",
      });
    }
    const porEtapa = new Map<string, { etapa: string; quantidade: number; valorCents: number }>();
    for (const item of abertas) {
      const linha = porEtapa.get(item.stage) ?? { etapa: item.stage, quantidade: 0, valorCents: 0 };
      linha.quantidade += 1; linha.valorCents += item.valueCents;
      porEtapa.set(item.stage, linha);
    }
    blocoComercial = {
      abertas: abertas.length,
      valorAbertoCents: soma(abertas.map((item) => item.valueCents)),
      valorPonderadoCents: soma(abertas.map((item) => Math.round(item.valueCents * item.probabilityPercent / 100))),
      ganhasNoPeriodo: ganhas.length,
      valorGanhoCents: soma(ganhas.map((item) => item.valueCents)),
      perdidasNoPeriodo: perdidas.length,
      conversao: percentual(ganhas.length, ganhas.length + perdidas.length),
      contatosAtrasados: paradas.length,
      porEtapa: [...porEtapa.values()],
    };
  }

  // ---- Propostas
  let blocoPropostas = null;
  if (propostas) {
    const enviadas = propostas.filter((item) => noPeriodo(item.sentDay, desde, ate));
    const aceitas = propostas.filter((item) => item.status === "accepted" && noPeriodo(item.acceptedDay, desde, ate));
    const aguardando = propostas.filter((item) => item.status === "sent");
    for (const item of aguardando) {
      if (item.validUntilDay && item.validUntilDay < hoje) continue;
      if (item.validUntilDay && diasEntre(hoje, item.validUntilDay) <= 3) {
        alertas.push({
          id: `proposta-vencendo:${item.id}`, severidade: "atencao", modulo: "proposals", entidadeId: item.id,
          titulo: `Proposta ${item.code} vence em ${diasEntre(hoje, item.validUntilDay)} dia(s)`,
          detalhe: `${item.title} · ${item.viewed ? "o cliente já abriu" : "o cliente ainda não abriu"} · validade até ${dataBr(item.validUntilDay)}.`,
          origem: "Data de envio e validade da proposta",
        });
      } else if (item.sentDay && diasEntre(item.sentDay, hoje) >= 7 && !item.viewed) {
        alertas.push({
          id: `proposta-sem-abertura:${item.id}`, severidade: "info", modulo: "proposals", entidadeId: item.id,
          titulo: `Proposta ${item.code} enviada há ${diasEntre(item.sentDay, hoje)} dias sem abertura`,
          detalhe: `${item.title}. Vale confirmar se o cliente recebeu o link.`,
          origem: "Registro de envio e de abertura da proposta",
        });
      }
    }
    blocoPropostas = {
      enviadasNoPeriodo: enviadas.length,
      aceitasNoPeriodo: aceitas.length,
      valorAceitoCents: soma(aceitas.map((item) => item.totalCents)),
      aguardandoResposta: aguardando.length,
      valorAguardandoCents: soma(aguardando.map((item) => item.totalCents)),
      // Das enviadas no período, quantas já foram aceitas.
      aceite: percentual(enviadas.filter((item) => item.status === "accepted").length, enviadas.length),
    };
  }

  // ---- Custos: orçamento aprovado × compras comprometidas, por obra
  let blocoCustos = null;
  if (orcamentos && compras) {
    // Vale o orçamento aprovado mais recente de cada obra.
    const aprovado = new Map<string, PainelOrcamento>();
    for (const item of orcamentos) {
      if (item.status !== "approved" || !item.projectId) continue;
      const atual = aprovado.get(item.projectId);
      if (!atual || (item.approvedDay ?? "") > (atual.approvedDay ?? "") || ((item.approvedDay ?? "") === (atual.approvedDay ?? "") && item.version > atual.version)) aprovado.set(item.projectId, item);
    }
    const comprometido = new Map<string, number>();
    for (const item of compras) {
      if (!item.projectId || !COMPRA_COMPROMETIDA.includes(item.status)) continue;
      comprometido.set(item.projectId, (comprometido.get(item.projectId) ?? 0) + (item.purchasedTotalCents ?? 0));
    }
    const porObra = [...aprovado.entries()].map(([projectId, orcamento]) => {
      const gasto = comprometido.get(projectId) ?? 0;
      return {
        projectId, nome: nomeDoProjeto.get(projectId) ?? orcamento.code,
        custoPrevistoCents: orcamento.directCostCents, vendaCents: orcamento.totalCents,
        comprometidoCents: gasto, consumo: percentual(gasto, orcamento.directCostCents),
      };
    }).sort((a, b) => (b.consumo ?? 0) - (a.consumo ?? 0));
    for (const obra of porObra) {
      if (obra.custoPrevistoCents <= 0) continue;
      if (obra.comprometidoCents > obra.custoPrevistoCents) {
        alertas.push({
          id: `custo-estourado:${obra.projectId}`, severidade: "critico", modulo: "purchases", entidadeId: obra.projectId,
          titulo: `Compras acima do custo orçado em ${obra.nome}`,
          detalhe: `Comprometido ${reais(obra.comprometidoCents)} contra ${reais(obra.custoPrevistoCents)} de custo direto no orçamento aprovado (${obra.consumo}%).`,
          origem: "Total dos pedidos comprados da obra contra o custo direto do orçamento aprovado",
        });
      } else {
        const projeto = (entrada.projetos ?? []).find((item) => item.id === obra.projectId);
        // Dinheiro saindo mais rápido que a obra anda: 20 pontos de folga antes de avisar.
        if (projeto && obra.consumo !== null && obra.consumo - projeto.progressPercent >= 20 && obra.consumo >= 50) {
          alertas.push({
            id: `custo-adiantado:${obra.projectId}`, severidade: "atencao", modulo: "purchases", entidadeId: obra.projectId,
            titulo: `Custo corre à frente da obra em ${obra.nome}`,
            detalhe: `${obra.consumo}% do custo orçado já está comprometido em compras, com ${projeto.progressPercent}% de avanço físico.`,
            origem: "Pedidos comprados, orçamento aprovado e avanço registrado da obra",
          });
        }
      }
    }
    const compradas = compras.filter((item) => COMPRA_COMPROMETIDA.includes(item.status) && noPeriodo(item.orderedDay, desde, ate));
    const entregaAtrasada = compras.filter((item) => (item.status === "comprado" || item.status === "em_entrega") && item.expectedDeliveryDay !== null && item.expectedDeliveryDay < hoje);
    for (const item of entregaAtrasada.slice(0, 4)) {
      alertas.push({
        id: `entrega-atrasada:${item.id}`, severidade: "atencao", modulo: "purchases", entidadeId: item.id,
        titulo: `Entrega atrasada: pedido nº ${item.number}`,
        detalhe: `${item.title} · prevista para ${dataBr(item.expectedDeliveryDay!)}, há ${diasEntre(item.expectedDeliveryDay!, hoje)} dia(s).`,
        origem: "Previsão de entrega do pedido de compra",
      });
    }
    blocoCustos = {
      obrasComOrcamentoAprovado: porObra.length,
      custoPrevistoCents: soma(porObra.map((obra) => obra.custoPrevistoCents)),
      vendaAprovadaCents: soma(porObra.map((obra) => obra.vendaCents)),
      comprometidoCents: soma(porObra.map((obra) => obra.comprometidoCents)),
      compradoNoPeriodoCents: soma(compradas.map((item) => item.purchasedTotalCents ?? 0)),
      pedidosAbertos: compras.filter((item) => item.status === "a_orcar" || item.status === "a_comprar").length,
      entregasAtrasadas: entregaAtrasada.length,
      porObra: porObra.slice(0, 8),
    };
  }

  // ---- Cobranças emitidas pela plataforma (a situação vem da confirmação do financeiro)
  let blocoCobrancas = null;
  if (cobrancas) {
    const validas = cobrancas.filter((item) => !COBRANCA_FORA.includes(item.status) && item.status !== "pending");
    const pagas = validas.filter((item) => COBRANCA_PAGA.includes(item.status));
    const emAberto = validas.filter((item) => !COBRANCA_PAGA.includes(item.status));
    const vencidas = emAberto.filter((item) => item.dueDay < hoje);
    for (const item of vencidas.slice(0, 4)) {
      alertas.push({
        id: `cobranca-vencida:${item.id}`, severidade: "critico", modulo: "finance", entidadeId: item.id,
        titulo: `Cobrança vencida: ${reais(item.amountCents)}`,
        detalhe: `${item.description} · ${nomeDoProjeto.get(item.projectId) ?? "Obra"} · venceu em ${dataBr(item.dueDay)}.`,
        origem: "Cobrança emitida pela plataforma, com a situação confirmada pelo financeiro",
      });
    }
    blocoCobrancas = {
      emAberto: emAberto.length,
      aReceberCents: soma(emAberto.map((item) => item.amountCents)),
      vencidas: vencidas.length,
      vencidoCents: soma(vencidas.map((item) => item.amountCents)),
      recebidoNoPeriodoCents: soma(pagas.filter((item) => noPeriodo(item.dueDay, desde, ate)).map((item) => item.amountCents)),
      inadimplencia: percentual(soma(vencidas.map((item) => item.amountCents)), soma(validas.map((item) => item.amountCents))),
    };
  }

  // ---- Série mensal: contratado (propostas aceitas) × comprometido em compras × tarefas concluídas
  const serie = meses(desde, ate).map((mes) => ({
    mes,
    contratadoCents: propostas ? soma(propostas.filter((item) => item.status === "accepted" && item.acceptedDay?.startsWith(mes)).map((item) => item.totalCents)) : null,
    compradoCents: compras ? soma(compras.filter((item) => COMPRA_COMPROMETIDA.includes(item.status) && item.orderedDay?.startsWith(mes)).map((item) => item.purchasedTotalCents ?? 0)) : null,
    tarefasConcluidas: tarefas ? tarefas.filter((item) => item.status === "done" && item.completedDay?.startsWith(mes)).length : null,
  }));

  const peso: Record<Severidade, number> = { critico: 0, atencao: 1, info: 2 };
  alertas.sort((a, b) => peso[a.severidade] - peso[b.severidade]);

  return {
    periodo: { desde, ate, hoje },
    projetos: blocoProjetos, tarefas: blocoTarefas, comercial: blocoComercial, propostas: blocoPropostas,
    custos: blocoCustos, cobrancas: blocoCobrancas, serie, alertas,
  };
}

export type Painel = ReturnType<typeof montarPainel>;

function dataBr(dia: string) {
  const [ano, mes, d] = dia.split("-");
  return `${d}/${mes}/${ano}`;
}
function reais(centavos: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(centavos / 100);
}
