# Etapas, medições e caminho crítico

Regras de cálculo e limites do que a central da obra e o cronograma mostram. O cálculo é
puro e testado: `lib/obra.ts` e `lib/cronograma-cpm.ts`. As rotas ficam em
`app/api/projects/[projectId]/{etapas,medicoes,resultado}` e `app/api/schedule`.

## Etapas e marcos

- Etapa tem nome, início e fim previstos e valor previsto (centavos). Marco é uma data de
  controle: guarda só o fim previsto, não tem valor e não pesa no avanço.
- Ler exige `projects` ver; escrever, `projects` editar. Valor previsto é dado de orçamento:
  só aparece para quem lê Orçamentos e só é digitado por quem edita Orçamentos.
- Edição e exclusão levam `revision`; revisão defasada responde 409. Etapa com medição não é
  excluída (409): desfaça as medições antes.
- "Gerar do orçamento aprovado": cada grupo do orçamento vira uma etapa com valor igual à
  soma de `ROUND(quantidade × preço unitário)` dos itens do grupo. Itens fora de grupo viram
  a etapa "Itens sem etapa no orçamento"; orçamento sem grupos vira uma etapa única. O
  orçamento precisa ser aprovado, desta obra e desta empresa, e não gera duas vezes. A origem
  fica em `budget_item_id` (o grupo, ou o próprio orçamento na etapa sem grupo).
- Limite: 200 etapas por obra.

## Medições

- Medição é o incremento percentual executado numa etapa numa data (até duas casas, sem data
  futura). A soma por etapa nunca passa de 100: a conferência está dentro do `INSERT`, então
  duas medições simultâneas não estouram o teto.
- `clientKey` identifica o envio. Repetir a mesma chave com os mesmos dados devolve a medição
  já gravada; com dados diferentes, 409.
- Só a última medição de cada etapa pode ser desfeita, e a exclusão fica na auditoria com
  etapa, data, percentual e autor.
- Avanço físico da obra = média do percentual das etapas ponderada pelo valor previsto.
  Quando nenhuma etapa tem valor, todas pesam igual. A cada medição o servidor grava esse
  número, arredondado, em `projects.progress_percent`, no mesmo lote. Enquanto a obra não tem
  medição, o avanço informado à mão continua valendo.
- Valor medido = valor previsto da etapa × percentual executado.

## Cronograma físico-financeiro e curva S

- Previsto do mês: o valor da etapa dividido por igual entre os dias do início ao fim
  previstos (contando os dois). Realizado do mês: valor da etapa × percentual medido no mês.
  O arredondamento é feito no acumulado, para a soma dos meses fechar com o valor da etapa.
- A curva é em % da obra. Sem nenhum valor previsto ela é só física (pesos iguais).
- Etapa sem início e fim fica fora do previsto e a tela diz quantas são. Mês futuro não tem
  realizado.
- Desvio de prazo da etapa = executado − esperado hoje, em pontos percentuais; o esperado é
  linear entre início e fim. Sem datas não há desvio.
- Previsão de término: ritmo médio entre a primeira e a última data de medição, aplicado ao
  que falta, a partir da última medição (ou de hoje, se ela já passou). Com menos de duas
  medições em dias diferentes, ou sem avanço entre elas, a resposta é "sem base".

## Previsto × realizado de custo

- Previsto: custo direto e preço do orçamento aprovado mais recente da obra. Sem orçamento
  aprovado, o previsto vem nulo com o motivo — nunca zero.
- Comprometido: soma do valor comprado dos pedidos da obra em comprado, em entrega ou
  entregue. Pedido comprado sem valor é contado à parte. "A comprar" é só contagem.
- Compras não incluem mão de obra nem lançamentos do financeiro: a Drap segue sendo a fonte
  dos dados financeiros.
- Sem leitura de Orçamentos ou de Compras, o bloco correspondente vem nulo e a tela diz
  "sem acesso".

## Caminho crítico (CPM)

- Calendário: dias úteis de segunda a sexta. A função aceita lista de feriados, mas ainda
  não há cadastro de feriados; a tela avisa que eles não entram.
- Duração da tarefa: dias úteis entre início e prazo; sem as duas datas, estimativa ÷ 8 h;
  sem nenhuma, 1 dia (declarado em `durationSource: "minimo"`).
- Uma predecessora por tarefa (`parent_task_id`), término → início. A data de início da
  tarefa entra como "não começa antes de". Cada projeto é uma rede própria.
- Folga total = início mais tarde − início mais cedo, em dias úteis; crítica é a tarefa de
  folga zero. Tarefas em ciclo (ou que dependem de um ciclo) ficam fora do cálculo e o projeto
  é sinalizado.
- `GET /api/schedule` lista até 200 tarefas (as sem prazo por último), mas calcula o caminho
  crítico com todas as tarefas dos projetos listados. Campos acrescentados por tarefa:
  `critical`, `slackDays`, `earlyStart`, `earlyFinish`, `lateStart`, `lateFinish`,
  `durationDays`, `durationSource`; e, na raiz, `projects` e `truncated`.
