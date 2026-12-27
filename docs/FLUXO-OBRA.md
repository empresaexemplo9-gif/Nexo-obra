# Da planta à entrega da obra

## Colocar esta versão em uso

O pacote contém o código da aplicação e a migração aditiva `0036_fluxo_obra`. Use o processo de publicação existente e confira o estado do banco em `/superadmin`. Se houver pendências, faça uma cópia de segurança e use **Atualizar banco de dados**. A tabela de migrações deve registrar `0036_fluxo_obra` antes de liberar o uso. Consulte [Atualização do banco](ATUALIZAR-BANCO.md).

A migração guarda os vínculos com a planta e os pedidos, o histórico das propostas editadas, as conferências de notas e as vistorias. Pedidos e materiais antigos continuam como foram cadastrados. A equipe deve conferir manualmente os vínculos de pedidos anteriores à atualização. O sistema não gera entradas retroativas de estoque.

Os novos fluxos usam regras de cálculo e as permissões da empresa. Não exigem uma chave de IA.

## 1. Criador de layout → Orçamentos → Compras

1. Vincule o layout à obra e salve. Abra **Orçar pisos** e selecione os ambientes. O cálculo usa os polígonos dos cômodos salvos. Confira as medidas e desconte vãos ou recortes em m².
2. Informe o custo ou selecione um produto ativo de Compras. O cadastro pode trazer referências da biblioteca, SINAPI ou GOINFRA. Verifique se o custo já inclui perda. Sem embalagem, o material fica em m². Para compra em caixa, informe a cobertura em m² por caixa. A quantidade arredonda para cima por ambiente.
3. Se quiser, informe o assentamento por m² útil. Ele fica em uma linha de mão de obra, sem perda ou arredondamento por embalagem.
4. Confira a prévia e grave um rascunho. Uma nova consulta à mesma versão mostra os valores anteriores. A atualização substitui somente os ambientes marcados e recalcula o preço com BDI e margem da versão. Se o orçamento estiver enviado ou fechado, crie uma cópia pelo próprio seletor. Revise à parte as linhas de ambientes excluídos do desenho.
5. Use **Preparar compra** em Orçamentos ou **Revisar compra** no resultado do layout. Selecione por etapa e tipo de custo. Os materiais com quantidade positiva vêm marcados, salvo os já pedidos na mesma versão. Selecione o produto correto ou confirme o novo cadastro. Um material orçado em m² também pode ser convertido em caixas nesta etapa.
6. Confira quantas linhas ficaram de fora e os lotes de até 200 itens. Cada pedido preserva a obra e a referência aos itens copiados. O bloqueio de repetição vale para linhas já incluídas em pedidos ativos da mesma versão. Antes de comprar por uma cópia da versão, confira o que foi pedido na anterior.
7. Lance as cotações, escolha o fornecedor e confirme a compra. O recebimento dos itens vinculados alimenta o estoque conforme as quantidades efetivamente recebidas.

**Exemplo para conferir** — No modelo Apartamento compacto, a sala e a cozinha somam 24 m². Com 10% de perda, são 26,4 m². Caixas com 2 m² e custo de R$ 100 resultam em 14 caixas e R$ 1.400 de material. Assentamento a R$ 50 por m² acrescenta R$ 1.200 e leva o custo direto a R$ 2.600.

O levantamento automático cobre pisos do Criador de layout. Para os quantitativos do CAD, confira a lista das camadas incluídas. As ocultas ficam fora por padrão. Marque **Incluir também as camadas ocultas** para considerá-las. A escala de arquivos importados precisa ser conferida.

## 2. Conferir documentos

**Propostas** — Crie uma proposta a partir do orçamento e consulte a conferência interna. Ela destaca alterações de preço, unidade, quantidade e descrição, inclusões, exclusões e desconto. A edição mostra 50 linhas por página e o documento mantém todos os itens, até 2.000. Ao enviar ou agendar, confirme as diferenças. Para propostas anteriores à atualização, a comparação pode usar descrição e unidade. Se ambas mudarem, confira a exclusão e a inclusão separadamente.

O link de uma proposta enviada continua mostrando a versão atual. Ao salvar uma edição desse link, a versão anterior fica no histórico interno. A proposta aceita continua travada. O histórico passa a ser registrado com esta atualização.

**Compras** — No pedido comprado, em entrega ou entregue, abra **Conferir nova nota**. Confirme o fornecedor e digite série e número de forma consistente, total, frete, desconto, quantidades e preços unitários. Deixe em branco as duas colunas das linhas ausentes. A conferência compara o valor de cada linha, o saldo recebido, o faturado anteriormente e o frete e desconto acumulados. Registre a providência para qualquer alerta. Uma mesma série e número ativos para o fornecedor não podem ser lançados duas vezes na empresa. Para corrigir, cancele a conferência com um motivo e registre a nova. As consultas anteriores mantêm a situação observada na data da conferência.

A entrada é manual e cada nota está ligada a um único pedido. Se uma nota reunir vários pedidos, faça a conciliação fora desse fluxo. A conferência não faz validação fiscal, não altera o estoque e não ordena pagamento.

**Exemplo** — Receba 12 das 14 caixas. Uma nota com 12 caixas a R$ 105 aponta R$ 60 de diferença de preço. O saldo de entrega permanece em duas caixas.

## 3. Pauta semanal da obra

Na Central da Obra, abra **Pauta semanal**. A tela usa o fuso da empresa, cobre hoje e os seis dias anteriores e mostra os próximos sete dias. As pendências vencidas continuam visíveis. Expanda cada linha para ler a origem. Diário e Compras também oferecem acesso direto ao registro. A pauta interna pode ser copiada ou impressa.

Para o cliente, selecione somente os avanços que deseja compartilhar e escreva as decisões que exigem retorno. Selecione o acesso do destinatário e revise o texto e as fotos de um único registro antes de autorizar a publicação no Portal. O sistema mantém a pauta interna separada e não envia mensagens automaticamente.

## 4. Vistorias no Diário

No registro da obra, anexe a foto em **Fotos** e abra **Nova vistoria**. Informe ambiente, objeto, unidade, medição, valor previsto, tolerância, referência e página. A comparação usa a tolerância para os dois lados. Sem medida, previsão, foto, referência ou página, a observação é inconclusiva.

Para pendências, indique responsável e prazo. Com permissão de edição de Tarefas, é possível criar a tarefa ao confirmar a vistoria. Para encerrar, anexe outra foto ao mesmo registro, informe a nova medição e registre o parecer profissional. O encerramento conclui a tarefa vinculada, preserva os dois registros e retira a pendência da pauta. **Imprimir relatório** abre o documento com imagens e permite salvar em PDF pelo navegador. O resultado da comparação é um registro de campo. A conclusão técnica cabe ao profissional responsável.

## Verificação local

Os testes em `tests/fluxo-obra.test.mjs` usam banco SQLite isolado e as rotas da aplicação. Com as dependências instaladas, execute `node --test tests/fluxo-obra.test.mjs tests/prancheta.test.mjs tests/demonstracao.test.mjs`. A demonstração pública aceita simular o cálculo de piso e do orçamento. As compras e outras operações da conta continuam bloqueadas nessa demonstração.
