# CRM

Aba **CRM e clientes** (grupo Comercial). Permissão `crm`: quem vê lê funil, fichas e
indicadores; quem edita cria, move, registra contato e exclui. Converter em projeto pede
também edição em `projects`.

## Telas

- **Funil**: uma coluna por etapa (Novo, Diagnóstico, Proposta, Negociação, Ganho, Perdido,
  mais as etapas próprias da empresa). Cada oportunidade muda de etapa pelo seletor do
  próprio cartão. Filtros por responsável e etapa são aplicados no servidor. A listagem traz
  até 300 oportunidades; quando há mais, a tela avisa (`total` e `truncated` na resposta).
- **Ficha da oportunidade**: dados, origem do lead, motivo da perda, linha do tempo e o
  formulário **Registrar contato** (tipo, data, resumo). Editar, converter e excluir ficam
  à vista.
- **Clientes**: lista e **ficha do cliente** com dados, oportunidades, projetos, propostas e
  histórico de relacionamento. Projetos e propostas só aparecem para quem tem a permissão do
  módulo; sem ela a ficha diz que o acesso não inclui o bloco.
- **Indicadores**: conversão, ticket médio, ciclo médio, funil por etapa, conversão por
  origem, desempenho por responsável, motivos de perda e previsão por mês.

## Regras

- **Histórico** (`crm_activities`): ligação, reunião, visita, e-mail, WhatsApp e anotação são
  registrados pela equipe; o autor é quem está na sessão e a data não pode ser futura.
  **Mudança de etapa** é gravada só pelo servidor, no mesmo lote da mudança ("Novo →
  Proposta"), inclusive na conversão em projeto.
- **Perda exige motivo**: mover para Perdido sem `lostReason` é recusado (400). Reabrir a
  oportunidade apaga o motivo.
- **Origem** (`source`): texto livre com sugestões; base da conversão por origem.
- **Exclusão**: oportunidade convertida não é excluída; as demais levam o histórico junto.
  Cliente com projeto, oportunidade, proposta ou cobrança não é excluído.
- **Aceite de proposta**: quando o cliente aceita uma proposta de um projeto que nasceu de
  uma oportunidade (`won_project_id`), o aceite entra como anotação no histórico dela. Não há
  ligação por adivinhação: oportunidade aberta do mesmo cliente não é tocada.

## Indicadores

`GET /api/crm/indicadores?desde=AAAA-MM-DD&ate=AAAA-MM-DD`, calculado em SQL sobre todas as
oportunidades da empresa (sem o limite de 300).

- **Abertas** são a situação de agora; o período não as filtra.
- **Encerradas** (ganhas e perdidas) entram pela data de encerramento: a última mudança de
  etapa do histórico ou, em oportunidade antiga sem histórico, a última atualização. Datas
  comparadas pelo dia em UTC.
- Taxa de conversão = ganhas ÷ encerradas no período. Ticket médio = valor das ganhas ÷
  ganhas. Ciclo médio = dias da criação ao ganho. Valor ponderado = valor × probabilidade.
- Previsão = valor ponderado das abertas pelo mês do próximo passo. Oportunidade sem data
  fica fora e é contada à parte.
- Sem base (nenhuma encerrada, nenhuma ganha, nenhuma data) o campo vem `null` e a tela
  mostra "Sem base", nunca zero.

## Código

- `lib/crm.ts`: etapas, tipos de contato, origens. `lib/crm-indicadores.ts`: razões e médias.
- `lib/server/crm-records.ts`: leitura e formato de oportunidade e atividade.
- `app/api/crm/**`: lista, oportunidade, `[opportunityId]/atividades`, `indicadores`.
- `app/api/clients/[clientId]/historico`: ficha do cliente.
- `components/crm-workspace.tsx`, `components/crm/**`.
- Testes: `tests/crm-api.test.mjs`, `tests/crm-indicadores.test.mjs`, `tests/crm-ui.test.mjs`.
