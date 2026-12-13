# Auditoria da plataforma — dezembro de 2026

Auditoria feita por leitura integral do código (schema, 154 rotas de API, serviços e telas),
com a suíte de base executada antes de qualquer alteração: tipagem e lint sem erros, build
de produção concluído e 1.107 testes passando. "Existe" abaixo significa fluxo que persiste
dado e respeita permissão; tela ou endpoint isolado não conta.

Prioridade: **P0** corrige falha ou risco; **P1** fecha lacuna que impede uso profissional;
**P2** aprofunda; **P3** depende de terceiro ou de decisão do dono do produto.

## Matriz por módulo

| Módulo | Existe e funciona | Incompleto / problema encontrado | Necessário | Prior. | Plano | Critério de validação |
| --- | --- | --- | --- | --- | --- | --- |
| Visão geral | Prioridade do dia, tarefas e projetos reais | Só 4 contagens, calculadas sobre listas cortadas (100 projetos, 200 tarefas); uma lista com erro derrubava a tela inteira; busca do topo só filtrava o módulo aberto | Indicadores gerenciais, filtros, alertas, busca global | P1 | **Feito**: `/api/overview`, `lib/painel.ts`, `/api/search` | Números conferidos à mão em teste; bloco sem permissão vem nulo; outra empresa nunca entra |
| CRM e clientes | Oportunidade, etapa, conversão atômica em projeto | Sem histórico de contatos; motivo de perda nunca pedido; sem origem do lead; sem indicadores; listagem cortada em 300 sem aviso; exclusão sem botão | Atividades, perda com motivo, indicadores de conversão, ficha do cliente | P1 | Fatia CRM (em execução nesta entrega) | Testes de atividade, permissão, isolamento e indicadores conferidos à mão |
| Projetos e obras | Cadastro, edição, central da obra | Sem etapas, marcos ou medições; avanço digitado à mão; central só leitura, com "Compras: próxima conexão" defasado | Etapas, medições, avanço calculado, curva S, previsto × realizado | P1 | Fatia Obra (em execução) | Soma de medição nunca passa de 100%; avanço da obra recalculado no mesmo lote |
| Cronograma | Datas, predecessora única, linha do tempo, recusa de ciclo | Sem caminho crítico, calendário útil nem folga; tarefas sem prazo vinham primeiro e as datadas eram as cortadas | CPM com dias úteis, folga, destaque do crítico | P1 | Fatia Obra (em execução); ordenação **corrigida** | Rede em série e paralela conferida à mão, fim de semana, feriado, ciclo |
| Orçamentos | Versões, itens em lote, biblioteca, SINAPI local, cópia, relatório | Item não se editava nem excluía; BDI e margem não se alteravam pela tela; lista plana (`parent_item_id` nunca usado); total do cabeçalho divergia da soma das linhas com quantidade fracionada; numeração de versão misturava obras | Edição de item, etapas, composição do BDI, curva ABC, comparação de versões, Excel | P0/P1 | Fatia Orçamento (em execução) | Regressão 3 × 0,5 × R$ 1,01; BDI conferido à mão; orçamento enviado segue imutável |
| Propostas | Editor, envio, link assinado, abertura, aceite com cópia exata | Aceite não chegava ao orçamento nem ao projeto; condição de pagamento só em texto livre | Propagação controlada do aceite; parcelas em centavos | P1 | Fatia CRM/Proposta (em execução) | Aceite repetido não duplica; rascunho não é aprovado; soma das parcelas exata |
| Compras e estoque | Pedido, cotação, comparativo, compra, recebimento parcial, estoque com mínimo | Item copiado do orçamento sem produto não entra no estoque; sem transferência entre locais; compra não chega ao financeiro; baixa sem custo | Transferência; custo realizado por obra | P2 | Previsto × realizado por obra na fatia Obra; transferência na sequência | Saldo nunca negativo; transferência atômica |
| Financeiro | Resumo, lançamentos, cobrança idempotente, NFS-e, centro de custo, webhook HMAC | NFS-e tratava 5xx/429 como recusa definitiva (risco de segunda nota); evento fora de ordem revertia "paga"; cobrança presa em pendente; escritas do proxy sem auditoria; "hoje" em UTC | Correções de integridade; DRE, conciliação e plano de contas continuam sendo da Drap | P0 | **Feito** (ver Segurança) | Testes de evento fora de ordem, reprocessamento e classificação de erro |
| Equipe | Perfis, matriz de permissão, convites, delegação, redefinição de senha | `time_entries` sem nenhuma leitura ou escrita; capacidade semanal não comparada com a carga | Apontamento de horas e produtividade | P2 | Próxima fatia | — |
| Arquivos / Prancheta | Upload cifrado em partes, visualizadores, conversões | Dois armazenamentos paralelos (`project_files` e `org_files`); sem pastas nem etiquetas | Unificar e organizar | P2 | Próxima fatia; exige migração de dados com plano | — |
| Editor CAD | Comandos, camadas, encaixe, DWG/DXF, quantitativo | Espaço de papel, pranchas e sólidos 3D não implementados (declarado em `docs/cad-implementation.md`) | Pranchas e impressão em escala | P2 | Próxima fatia | — |
| Portal do cliente | Convite por obra, publicação seletiva, aprovação com evidência | Só "avanço" e "aprovação"; sem documentos nem cronograma | Publicar etapas/medições e documentos autorizados | P2 | Depois das etapas e medições | — |
| Lembretes e metas | Cobranças, propostas, compras, metas com realizado calculado | Tarefa criada pela tela **nunca** aparecia (prazo em texto comparado com número) | Correção | P0 | **Feito** | Teste com prazo em texto ISO |
| Planilha | Motor de fórmulas, formatação, XLSX | `=SOMA(A1,2)` e `=SE(A1>5,1,0)` dão erro; `1.500` vale 1500 na célula e 1,5 na fórmula; faltam funções de data | Corrigir separadores e ampliar funções | P2 | Próxima fatia | — |

## Segurança e confiabilidade

Verificado e correto: todo `prepare()` de `app/api` e `lib/server` filtra a empresa da
sessão; toda chave estrangeira vinda do navegador é conferida contra a empresa antes de
gravar (nenhum IDOR encontrado); trava de origem em toda escrita de negócio; sessão em
cookie `__Host-` assinado; cron com segredo comparado em tempo constante; webhook com HMAC,
janela de tempo e idempotência; tokens de convite, portal e proposta guardados como hash.

| Achado | Gravidade | Situação |
| --- | --- | --- |
| NFS-e: 408/429/5xx viravam recusa definitiva | Alta | **Corrigido** — ficam "não confirmada", reenviável com a mesma chave |
| Bloqueio de login contornável (User-Agent na chave; contagem ler-depois-gravar) | Alta | **Corrigido** — incremento atômico, chave por endereço, teto por e-mail |
| Senha podia ser definida para e-mail membro de outra empresa | Média | **Corrigido** — recusado; só convite por link |
| Escritas do proxy financeiro sem auditoria | Média | **Corrigido** |
| Cobrança presa em `pending` | Média | **Corrigido** — retomável com a mesma chave após 5 minutos |
| Evento de cobrança fora de ordem; reprocesso de evento já aplicado | Média | **Corrigido** |
| `/api/health` devolvia trecho do hash mal configurado | Média | **Corrigido** |
| Aceite de convite e parâmetros sem trava de origem; sem cabeçalhos globais | Baixa | **Corrigido** (HSTS, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy) |
| Conta `oikos@admin` com hash de senha no repositório, criada na primeira tentativa de login | Alta | **Pendente de decisão do dono do produto** — foi pedida assim (`docs/ESPACO-OIKOS.md`); mover o hash para variável de ambiente exige configurar a publicação antes, senão o acesso para |
| Convite não aplica hierarquia de cargo (admin convida admin) | Baixa | Pendente — muda regra de negócio |
| Upload confia no tipo informado pelo navegador em `files` e `studio/assets` | Baixa | Pendente — mitigado por `nosniff` e download como anexo |
| Sem limite de requisições nas rotas autenticadas; `/api/reunioes` com teto global | Baixa | Pendente — precisa de armazenamento de contagem (Redis/KV) na publicação |
| Sem CSP de script | Baixa | Pendente — exige medir workers e WebAssembly dos visualizadores |
| `docs/BACKEND.md` descreve identidade por cabeçalho | Baixa | Pendente de revisão do documento |

## Integrações

| Integração | Estado real | Pendência |
| --- | --- | --- |
| Drap (financeiro) | Código completo contra a API publicada; testes de contrato com payloads anonimizados | Homologação com credencial real — depende da Drap |
| SINAPI | Importação retomável e renovação mensal | A Caixa respondeu 403/429 ao servidor; homologação com planilha real pendente |
| GOINFRA | Busca diária e importação | `GOINFRA_INDICE_URL` e planilha real pendentes |
| E-mail e WhatsApp | Só link `mailto:`/`wa.me` montado para o usuário enviar | Envio automático exige provedor contratado (não há) |
| Assinatura digital | Aceite eletrônico próprio com evidência | Provedor ICP-Brasil não contratado |
| Inteligência artificial | Alertas e análises por regra, com origem declarada | Assistente em linguagem natural exige chave de API de modelo, não configurada |

## O que não foi tocado nesta entrega

Nenhuma migração destrutiva, nenhum dado de produção, nenhuma publicação. A migração
`0034` só acrescenta tabelas e colunas.
