# Orçamentos

Regras do orçamento de obra: como o total é calculado, como o BDI é composto e o que as
análises mostram. O código de referência está em `lib/server/orcamento.ts` (servidor),
`lib/orcamento-bdi.ts` e `lib/orcamento-analise.ts` (módulos puros, com testes).

## Dinheiro e arredondamento

- Custos e preços ficam em **centavos inteiros**. Reais só aparecem na tela e no Excel.
- Total da linha = `ROUND(quantidade × preço unitário)`, em centavos.
- Total do orçamento = **soma das linhas já arredondadas**. Nunca se arredonda a soma:
  três linhas de 0,5 × R$ 1,01 valem R$ 0,51 cada e o total é R$ 1,53 (não R$ 1,52).
- A mesma regra vale para o custo direto, a reprecificação, a cópia, o relatório, as
  análises e o Excel. O recálculo do cabeçalho é um só: `recalcularTotais`.
- Cabeçalhos gravados antes desta regra não são reescritos; qualquer edição, a cópia e o
  relatório já usam a soma das linhas.

## Versões

- A versão é contada por **código dentro da empresa** (índice único empresa + código + versão).
- Um código pertence a uma obra só. Criar um orçamento com o código de outra obra responde
  `409 budget_code_in_use`. A cópia mantém a obra e recebe a próxima versão.
- Só o rascunho muda. Depois de enviado, itens, etapas, ordem, BDI e margem respondem
  `409 budget_locked`; o status é conferido dentro do próprio `UPDATE`/`DELETE`.

## Itens e etapas

- Linha `kind = 'item'` tem quantidade, custo, preço, tipo de custo (material, mão de obra,
  equipamento, terceiros, serviço) e memória de cálculo (texto livre).
- Linha `kind = 'group'` é a **etapa**: só tem nome e posição, nunca entra no total e mostra
  o subtotal dos itens que apontam para ela (`parent_item_id`). Há um nível só de etapa.
- Um item só entra em etapa da mesma versão.
- **Excluir uma etapa solta os itens** (ficam sem etapa); nada orçado é apagado junto.
- Quantidade zero é aceita (item a quantificar) e aparece como inconsistência.
- Preço vazio é automático: `custo × (1 + BDI) × (1 + margem)`. Mudar o custo, o BDI ou a
  margem reprecifica só os itens que ainda estão no preço automático; preço digitado fica.
- Origem do item: manual, biblioteca, SINAPI ou GOINFRA (`GET /api/budgets/goinfra?q=`,
  leitura das tabelas já importadas).

## BDI

Fórmula do Acórdão TCU 2622/2013 – Plenário:

```
BDI = ((1 + AC + S + R + G) × (1 + DF) × (1 + L) ÷ (1 − I)) − 1
```

AC administração central, S seguro, R risco, G garantia, DF despesa financeira, L lucro,
I tributos (PIS + COFINS + ISS + CPRB). Exemplo: AC 4,00 · S 0,40 · R 1,27 · G 0,40 ·
DF 1,23 · L 7,40 · I 6,15 → 1,0607 × 1,0123 × 1,074 ÷ 0,9385 − 1 = **22,88%**.

- `PATCH /api/budgets/:id` aceita `bdiBreakdown` (as dez parcelas, em %). O servidor calcula
  o percentual com duas casas e grava a composição; o `bdiPercent` do navegador é ignorado.
- Mandar só `bdiPercent` grava o percentual digitado e apaga a composição.
- Cada parcela vai de 0 a 100, os tributos somados ficam abaixo de 100 e o BDI não passa de 200%.

## Análises

- **Curva ABC** (`GET /api/budgets/:id/analysis`): itens do maior para o menor total. Classe
  A enquanto o acumulado anterior ao item está abaixo de 80%, B abaixo de 95%, C o resto —
  o item que cruza o limite fecha a classe, e o maior item é sempre A.
- **Tipo de custo**: custo, preço e participação de cada um dos cinco tipos.
- **Inconsistências**, cada uma com o item de origem: custo zero, preço abaixo do custo,
  quantidade zero, duplicado (mesmo código, ou mesma descrição + unidade), etapa vazia e
  item acima de 30% do total (com mais de um item no orçamento).
- **Comparar versões** (`GET /api/budgets/:id/compare?with=:base`): casa os itens por código
  e, no que sobrar, por descrição + unidade sem acento, caixa ou espaço extra. Mostra
  incluídos, removidos, alterados em quantidade ou preço e a diferença de total. As duas
  versões precisam ser da mesma empresa.

## Excel

`GET /api/budgets/:id/xlsx` gera quatro abas: Sintético (etapas com subtotal), Analítico
(todos os itens), Curva ABC e Resumo (custo direto, BDI e composição, margem, total, tipos
de custo). Valores saem como número, em reais com duas casas.

## Limites

- 2.000 linhas (itens + etapas) por versão; 200 por inclusão em lote.
- Quantidade até 1.000.000, com até 4 casas na tela.
- Memória de cálculo até 2.000 caracteres; descrição até 300.
- BDI até 200%; margem até 200%.
