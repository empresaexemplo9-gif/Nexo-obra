# Compras

Aba **Compras** (permissão “Compras e suprimentos”). Responde a três perguntas: o que a obra precisa e ainda não foi comprado, de quem comprar e quando o material chega.

## Fluxo

```mermaid
flowchart LR
    A["A orçar"] -->|escolher cotação completa| B["A comprar"]
    B -->|confirmar pedido| C["Comprado"]
    C -->|fornecedor despachou| D["Em entrega"]
    C -->|recebimento| D
    D -->|recebeu tudo| E["Entregue"]
    B -->|trocar fornecedor| A
    A & B & C & D -->|motivo| X["Cancelado"]
```

1. **Pedido de compra** (`PC-0001`, numeração por empresa): nome, obra, data em que a obra precisa, prioridade, endereço de entrega e itens. Os itens vêm do cadastro de produtos, avulsos, ou copiados de um orçamento da empresa (itens de primeiro nível, com o custo do orçamento como referência — exige leitura em Orçamentos).
2. **Cotações**: uma por fornecedor e pedido. Preço unitário por item (item sem preço fica de fora), prazo de entrega em dias, condição e prazo médio de pagamento, frete, desconto, validade, abertura para negociar (1 a 5) e observações da negociação. Reenviar substitui, não duplica.
3. **Comparativo**: matriz item × fornecedor com o menor preço de cada item destacado, total com frete e desconto, data de chegada se o pedido sair hoje e se ela chega antes da necessidade da obra, diferença para a referência (GOINFRA, SINAPI ou biblioteca) e uma nota de 0 a 100 — preço 45%, prazo de entrega 30%, negociação 15%, prazo de pagamento 10%. Só concorre cotação completa e dentro da validade. A recomendada é a de maior nota entre as que chegam a tempo. Também mostra quanto custaria comprar cada item do mais barato (sem frete).
4. **Escolha → pedido**: confirmar o pedido congela o total da cotação escolhida (`purchased_total_cents`) e calcula a previsão de entrega pelo prazo da cotação (editável). Depois disso itens e cotações não mudam. Corrigir a cotação escolhida antes do pedido devolve o pedido à escolha.
5. **Logística**: saída do fornecedor (transportadora ou veículo, rastreio ou placa, nova previsão), atualização da previsão, recebimento parcial ou total por item com data e observação (avaria, falta, troca). Receber mais do que foi comprado é recusado.
6. **Entregas**: atrasadas, chegam em até 7 dias, depois ou sem previsão — com fornecedor, transporte e endereço.

A linha do tempo do pedido registra cada passo com autor e hora; toda escrita também entra na auditoria da empresa.

## Fornecedores

Cadastro com CNPJ/CPF (único por empresa), contato, cidade/UF, o que fornece, condição de pagamento e prazo usuais e abertura para negociar — os três últimos viram sugestão ao lançar cotação. O cartão mostra o histórico real: cotações, compras ganhas, entregas no prazo, prazo real médio entre pedido e entrega e total comprado. Fornecedor é desativado, nunca apagado.

## Fornecedores reais: Receita Federal e lista de preços da loja

- **CNPJ na Receita**: no cadastro, o botão **Receita** consulta o CNPJ (dados abertos da Receita Federal, pela BrasilAPI) e preenche nome, cidade, UF, telefone, e-mail e atividade para a pessoa conferir. Depois de salvo, **Conferir CNPJ na Receita** grava razão social, situação cadastral e data da conferência — consulta feita pelo servidor, nunca vinda do navegador. CNPJ baixado, suspenso ou inapto aparece em vermelho no cartão. Dígito verificador errado nem chega a consultar; consulta indisponível, CNPJ inexistente ou resposta de outro CNPJ voltam como erro, sem preencher nada.
- **Lista de preços da loja**: a planilha que o fornecedor envia (XLSX ou CSV, colunas achadas pelo nome — descrição ou produto, unidade e preço; código opcional), com a data dos preços. Até 3.000 itens por fornecedor; a nova substitui a anterior inteira, num lote só. Os itens aparecem no catálogo (aba **Listas das lojas**), viram produto com o preço da loja e entram nas sugestões de fornecedor com o preço e a data da lista.

**Pendente:** a consulta de CNPJ foi testada com a resposta da BrasilAPI simulada; o ambiente de desenvolvimento não alcança o serviço. Conferir ao vivo na primeira consulta em produção.

## Produtos

- **Manual**: nome, código, categoria, unidade, marca, especificação e custo de referência opcional.
- **Materiais padrão**: 59 materiais de mercado (cimentos, cal, agregados, concreto usinado, vergalhões CA-50/CA-60 com massa nominal, tela soldada, blocos cerâmicos e de concreto, argamassas, revestimento, telhas, manta, tubos de PVC, caixa d'água, louça, cabos, eletroduto, disjuntor, tomadas, drywall e tinta), cada um com a norma ABNT que o define e a especificação a pedir. **Não têm preço**: preço muda por mês, praça e loja, e vem da SINAPI, da GOINFRA ou da lista da loja. A edição vigente de cada norma deve ser conferida no catálogo da ABNT, como os parâmetros normativos do CAD. Lista em `lib/catalogo-materiais.ts`.
- **Do catálogo**: busca nos materiais padrão, nas listas de preços das lojas, na GOINFRA, na SINAPI (referência aprovada da UF) ou na biblioteca de orçamentos da empresa. A tela envia só a referência; descrição, unidade e custo são lidos no servidor. Importar de novo devolve o mesmo produto.
- O histórico de preços mostra o que cada fornecedor cotou para o produto.

## Estoque

Aba **Estoque** dentro de Compras. O saldo é a soma dos movimentos por produto e local — cada obra tem o seu, e há o **Depósito central** — e não fica guardado em separado.

- **Entrada automática**: receber material de um pedido (total ou em parte) lança a entrada no local do pedido, pelo preço da cotação comprada, no mesmo lote que marca o item como recebido. Item avulso, sem produto cadastrado, não entra no estoque.
- **Entrada manual**: sobra de outra obra, compra no balcão, doação — com custo opcional.
- **Baixa**: material aplicado, perdido ou devolvido, com o destino obrigatório (serviço, frente ou motivo). A baixa nunca deixa saldo negativo: a conferência do saldo e a gravação são a mesma instrução, então duas baixas simultâneas não passam juntas.
- Reenviar o mesmo formulário depois de falha de rede não lança o movimento duas vezes (chave do formulário).
- **Estoque mínimo** por produto e local; zero desliga o aviso.

### Transferência entre locais

**Transferir** leva material do depósito central para uma obra, de uma obra para outra ou
de volta. São dois movimentos (`source = transferencia`): saída na origem e entrada no
destino, gravados no mesmo lote — se a origem não tem saldo, nenhum dos dois entra. O
material chega ao destino pelo custo médio das entradas com custo na origem; sem entrada
com custo, segue sem custo. A mesma chave do formulário reenviada não transfere duas vezes.

### Atenção

No topo da aba, e em **Lembretes do dia**:

- **Em falta** (saldo zerado) e **abaixo do mínimo**, dizendo se há compra aberta para aquele local e em que pé ela está;
- **Sem previsão de entrega**: pedido comprado sem data de chegada;
- **Entrega atrasada**: previsão vencida.

Os pedidos sem previsão também aparecem marcados no quadro e nas entregas.

### Outros fornecedores possíveis

Cada item de atenção e o detalhe do pedido (em “A orçar”, ou com entrega atrasada, sem previsão ou depois da necessidade) mostram até quatro fornecedores, com telefone e e-mail:

1. quem já cotou o mesmo produto para a empresa, com o último preço e prazo que deu — ordenado por entregas no prazo e depois por preço;
2. quem tem item parecido na lista de preços que enviou (as duas palavras mais longas do material, sem diferença de acento), com o preço e a data da lista;
3. quem declara no cadastro que fornece aquele material ou a categoria inteira do produto.

O fornecedor atual e quem já cotou o pedido ficam de fora. Sem histórico nem categoria parecida, a lista vem vazia e a tela diz isso — nenhuma indicação é inventada.

## Tabelas

Toda tabela de Compras ordena pela coluna clicada (clicar de novo inverte; vazio fica sempre no fim) e mantém o cabeçalho fixo ao rolar.

- **Pedidos**: além do quadro por etapa, uma lista ordenável com todos os pedidos (inclusive entregues e cancelados), filtro por etapa, valor com a diferença para a referência e a data que importa na etapa (obra precisa, previsão ou entrega).
- **Estoque**: saldo filtrado por situação (falta, zerado ou abaixo do mínimo) e cobertura do mínimo (saldo ÷ mínimo); movimentos filtrados por entrada ou baixa e pelo local escolhido.
- **Fornecedores**: tabela comparativa — prazo prometido contra o real, entregas no prazo, cotações ganhas, negociação, comprado e lista de preços — e os cartões com contato; filtro de ativos e desativados.
- **Produtos**: filtro por origem e "sem preço", unidade em coluna própria e última cotação com a diferença para a referência. Histórico de preços com menor, maior e média; resultado do catálogo em tabela ordenável por custo.
- **Pedido**: itens numerados com subtotal e total de referência e quanto falta receber; no comparativo, a coluna de itens fica fixa ao rolar os fornecedores.

## GOINFRA

A Agência Goiana de Infraestrutura e Transportes publica as tabelas de preços no portal do Governo de Goiás, em planilha, sem API. Cinco tabelas, cada uma com e sem desoneração: obras civis, rodoviária e insumos (materiais, mão de obra e equipamentos).

**Busca automática.** O cron diário `/api/cron/goinfra` (7h43, Brasília; exige `CRON_SECRET`) lê a página de tabelas configurada em `GOINFRA_INDICE_URL` e as páginas de tabela que ela liga, acha as planilhas XLSX/CSV e classifica cada uma pelo nome do arquivo (tabela, mês e regime, como em “OBRAS CIVIS - TABELA 291 - FEVEREIRO-2025 - COM DESONERAÇÃO”). Para cada tabela e regime importa só a referência mais nova que a ativa; nos outros dias não baixa nada. Só o portal (`goias.gov.br`, `goinfra.go.gov.br`) é acessado, sem seguir redirect. Uma tabela que falha não impede as outras e a ativa continua valendo; a falha aparece no painel. Arquivo cujo nome não diz tabela, mês e regime é deixado de fora, nunca adivinhado. **Buscar agora** no painel roda a mesma busca.

**Envio manual.** Continua em **Painel da plataforma → Referência GOINFRA** (XLSX ou CSV, até 30 MB), escolhendo tabela, regime e referência (mês). XLS antigo (Excel 97-2003) é recusado com aviso: salve como XLSX.

- **Todas as abas** da planilha são lidas e somadas; aba sem cabeçalho reconhecido (capa, notas) entra no registro com zero itens. O mesmo código em duas abas fica com a primeira ocorrência e conta como ignorado.
- As colunas são achadas pelo **nome** do cabeçalho (código, descrição, unidade e preço unitário), nas 30 primeiras linhas de cada aba; título de grupo, subtotal e rodapé são ignorados e contados.
- Uma tabela ativa por tipo e regime. A nova entra em separado e só troca de lugar com a anterior no fim, num único lote: quem busca durante a importação vê a tabela antiga inteira. Referência mais antiga que a ativa é recusada.
- O registro guarda arquivo, SHA-256, aba, contagens, quem importou e quando.
- Produto criado de uma tabela que depois foi substituída mantém o custo e o rótulo de onde veio; buscar de novo traz o preço vigente.

**Pendente:** homologar com a planilha real da GOINFRA e configurar `GOINFRA_INDICE_URL` com a página de tabelas do portal. O ambiente de desenvolvimento não alcança o site da agência, então o leitor foi construído pelo layout usual (código, descrição, unidade, preço) e testado com uma planilha de teste. Se a planilha oficial não for reconhecida, a importação é recusada com o motivo e as abas encontradas — nunca grava preço lido da coluna errada.

## Integração com o resto da plataforma

- **Obras e projetos**: todo pedido pode ser ligado a uma obra da empresa; o quadro e as entregas filtram por obra.
- **Orçamentos**: cópia dos itens de um orçamento para um pedido; biblioteca de orçamentos como catálogo de produtos.
- **SINAPI e GOINFRA**: catálogo e preço de referência do comparativo.
- **Lembretes do dia**: compra ainda não feita com necessidade nos próximos 7 dias, entrega prevista, atrasada ou sem previsão, e material em falta ou abaixo do mínimo. Somem sozinhos quando o pedido sai, chega ou é cancelado.
- **Financeiro**: a Drap continua sendo a fonte financeira. Compras não cria conta a pagar nem lançamento; o “comprado a receber” é a soma dos pedidos em andamento, não saldo.

## Permissões

| Perfil | Padrão |
| --- | --- |
| Contratante, administrador | ver e editar |
| Gestor | ver e editar |
| Financeiro, contabilidade, colaborador | ver |
| Parceiro, prestador, RH | sem acesso |

Contas com permissões já personalizadas não ganham o módulo sozinhas: o administrador libera em Equipe.

## Fora desta entrega

- Envio automático do pedido de cotação ou do pedido ao fornecedor (e-mail/WhatsApp).
- Lançamento da compra como conta a pagar na Drap.
- Transferência direta entre locais (hoje: baixa num local e entrada no outro).
- Inventário com contagem física e ajuste.
- Fornecedores e preços pré-cadastrados: a plataforma não semeia lojas nem preços. Cada empresa cadastra as lojas com que trabalha (com a conferência da Receita) e importa as listas que elas enviam.
