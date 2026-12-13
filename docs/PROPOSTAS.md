# Propostas

Aba **Propostas** (grupo Trabalho). Segue a permissão de **Orçamentos e propostas**: quem vê
orçamento vê proposta; quem edita orçamento cria, edita, envia e cancela.

## Fluxo

1. **Nova proposta**: de um orçamento (copia os itens e valores; o cliente vem do projeto)
   ou em branco. O número sai sozinho, `PROP-0001` em diante, por empresa.
2. **Editar**: título, cabeçalho, seções antes e depois dos valores (adicionar, renomear,
   reordenar, remover), itens (descrição, unidade, quantidade, valor), desconto, cronograma
   de pagamento, validade e fechamento. **Ver como o cliente** mostra o documento exatamente como ele recebe. O total é
   sempre recalculado no servidor.
3. **Enviar**: WhatsApp (`wa.me` com o número do cliente), e-mail (`mailto:` ou Gmail) ou
   copiar o link. A mensagem vem pronta e pode ser editada. Não há provedor de mensagem: o
   envio sai do WhatsApp ou do e-mail do próprio usuário, e a plataforma registra que o canal
   foi aberto com o link — não afirma entrega.
4. **Data e hora**: a proposta é datada no primeiro envio, no fuso da empresa. A validade
   (padrão 15 dias) conta a partir daí. Reenviar não muda a emissão.
5. **Agendar**: escolha data, hora e canal. O link fica fora do ar até o envio. Na hora
   marcada a proposta aparece como “Hora de enviar” nos Lembretes do dia, no sino e no topo da
   aba, com o envio pronto em um clique. Não há disparo automático, porque o envio depende do
   WhatsApp ou do e-mail da pessoa; por isso também não depende de tarefa agendada na Vercel.
6. **Abertura**: quando o cliente abre o link, a equipe é avisada (lembrete, sino e aviso na
   aba aberta). Só conta a abertura no navegador do cliente: a prévia que o WhatsApp e o e-mail
   geram do link não conta, nem a equipe conferindo, nem recarregar em menos de 10 minutos.
7. **Aceite**: o cliente informa nome (e CPF/CNPJ, opcional), confirma que leu e aceita na
   própria página. Ficam registrados data, hash de IP e navegador e uma cópia exata do conteúdo
   e do total aceitos. Se a equipe editar depois que o cliente abriu, o aceite é recusado até
   ele recarregar a versão nova. Proposta aceita fica travada; vencida não aceita; cancelada
   tira o link do ar.

## O que o aceite atualiza

No mesmo lote do aceite, sem recadastro:

- **Orçamento de origem**: se está *enviado*, passa a *aprovado* (com `approved_at`). Em
  rascunho, rejeitado, arquivado ou já aprovado ele não é tocado; o motivo fica no evento de
  auditoria e a aba Propostas mostra "não foi aprovado pelo aceite: estava em rascunho".
- **Projeto**: recebe o total aceito em `budget_cents` somente se ainda estava zerado. Valor
  que alguém já definiu é mantido.
- **CRM**: a oportunidade que foi convertida neste projeto recebe uma anotação no histórico.
  Não há ligação entre proposta e oportunidade aberta; nenhuma é marcada como ganha sozinha.
- **Auditoria**: evento `proposal.accepted` (id `aceite:<proposta>`), em nome de quem enviou a
  proposta, com `ator: "cliente:<nome>"`, o total e o que foi ou não propagado. Quando o
  orçamento é aprovado, também `budget.approved_by_proposal` no orçamento.

Cada efeito só acontece para o pedido que de fato aceitou; repetir o aceite devolve 409 e não
duplica nada. A resposta ao cliente não muda.

## Cronograma de pagamento

Opcional, em `content.parcelas`: `{ id, descricao, percentual | valorCents, vencimentoDias |
data }`. O valor vai em percentual do total **ou** em centavos, em todas as parcelas; o
vencimento, em dias após o aceite **ou** em data fixa.

- Percentuais (até quatro casas) somam exatamente 100; valores somam exatamente o total. Sem
  tolerância: o servidor recusa o que não fecha, refazendo a conta com os itens recebidos.
- Em percentual, cada parcela é arredondada ao centavo e a última absorve o resto
  (`parcelasEmCentavos`): R$ 1.000,00 em três dá 333,33 + 333,33 + 333,34.
- **Gerar parcelas** monta "entrada + N parcelas" a cada X dias; cada linha é editável.
- O cronograma aparece na página do cliente, na impressão e em **Ver como o cliente**. A cópia
  aceita guarda as parcelas em centavos e com a data de vencimento resolvida.
- Proposta sem `parcelas` (todas as anteriores) abre e imprime como antes.

## Link do cliente

`/proposta/<id>.<assinatura>`. A assinatura é HMAC-SHA256 com `SESSION_SECRET` sobre o id e
um `link_nonce` da linha: o link pode ser mostrado de novo para reenviar sem guardar segredo
em claro, e não dá para fabricar link de outra proposta. Página sem indexação e sem
`Referer`.

## Código

- `lib/proposals.ts`: tipos, validação do conteúdo, total, parcelas, mensagens e links de envio.
- `lib/server/proposals.ts`: link assinado, leitura, formato de resposta e efeitos do aceite.
- `app/api/proposals/**`: lista, criação, edição, cancelamento, envio e agendamento.
- `app/api/proposta/[token]/{view,accept}`: abertura e aceite pelo cliente.
- `app/proposta/[token]/page.tsx`, `components/proposal-*.tsx`, `components/proposals-workspace.tsx`.
- Testes: `tests/proposals-api.test.mjs`, `tests/proposta-aceite.test.mjs`,
  `tests/proposta-parcelas.test.mjs`.
