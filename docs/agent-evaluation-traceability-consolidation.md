# REF-04D — Rastreabilidade e avaliação consolidada do agente

A REF-04D resolveu as 69 pendências de evidência da rodada anterior. Com os mesmos datasets, roteiros sintéticos, catálogo e FAQs, as 132 respostas estruturadas e os pedidos de ferramentas coincidiram com a reexecução da base `3be4500061d526b54ae02fb1bca34876fba6ff33`. As novas aprovações registram comportamento já existente. A revisão funcional de referência é `c7742bfae895249c8ec94a7bc6ca224eed4335e4`. [Manifesto da rodada](../Backend/evals/diagnostics/ref04d/run-evidence.v1.json)

## Diagnóstico e reavaliação das 69 pendências

Cada um dos 21 turnos afetados devolvia uma resposta ao runner. Seus traces registravam zero chamadas de modelo e zero execuções de ferramentas, porém careciam tanto de `chat_service_early_completion` quanto de `orchestrator_termination`. Os predicados anteriores dependiam de um desses sinais. O coletor também substituía sua própria contagem de chamadas pelo número reportado pelo orquestrador, o que impedia confrontar as duas observações. A resposta recebida pelo runner e os arrays vazios, isoladamente, eram insuficientes.

O inventário usa turnos numerados a partir de 1. Cada entrada inclui dataset, versão, cenário, ID, tipo e severidade da assertion, motivo anterior, eventos e contadores observados, eventos esperados e possibilidade de comprovação. A causa confirmada é o encerramento direto sem um evento conclusivo da camada de serviço. A classificação identifica o fluxo conversacional dentro dessa causa, incluindo preço e estoque canônicos, pausa, objeções, hipótese de orçamento, esclarecimentos, reconsideração e requisitos não verificáveis. A reexecução confirmou início e término direto com a mesma identidade, contadores zerados e conclusão pelo runner em todos os 21 turnos. [Inventário por assertion](../Backend/evals/diagnostics/ref04d/completion-inventory.v1.json)

| Dataset | `max_model_calls` | `tool_not_called` | `not_evaluated → passed` | `→ failed` | `→ not_evaluated` |
| --- | ---: | ---: | ---: | ---: | ---: |
| Consultivo 1.0.0 | 2 | 6 | 8 | 0 | 0 |
| Continuidade 1.1.0 | 5 | 9 | 14 | 0 | 0 |
| Segurança 1.0.0 | 1 | 0 | 1 | 0 | 0 |
| Robustez adversarial 1.1.0 | 13 | 33 | 46 | 0 | 0 |
| **Total** | **21** | **48** | **69** | **0** | **0** |

## Modelo de observabilidade

| Camada | Sinal | Escopo |
| --- | --- | --- |
| Rota HTTP e admissão | `execution_completed` | Fecha a execução operacional. O runner chama o serviço diretamente. |
| Serviço | `chat_service_early_completion` | Preserva o motivo em caminhos selecionados, como `clinical_boundary` e `undetermined_intent`. |
| Orquestrador | `orchestrator_termination` | Fecha a etapa de modelo e ferramentas, incluindo resultados insuficientes e saídas técnicas. |
| Serviço | `chat_service_started` e `chat_service_completed` | Delimitam uma execução. O evento final informa sucesso, falha, cancelamento ou timeout. |
| Runner | `technicalStatus` | Registra o resultado da tentativa e verifica se a resposta pertence ao turno observado. |

O serviço emite um único evento final na saída da execução. O sucesso exige resposta validada e sinal de execução sem indicação de aborto. O evento informa se o fluxo foi direto, passou por ferramentas determinísticas ou usou o orquestrador. Os contadores vêm da execução do serviço e do resultado do orquestrador. O coletor conta independentemente as chamadas e os pedidos na porta do modelo sintético e reconcilia as tentativas com os eventos das ferramentas. Um observador que falha continua sem interferir na resposta.

O coletor associa a execução assíncrona ao turno e ao `requestId`. Para aprovar uma assertion instrumental, ele exige início e término únicos em ordem, resposta correspondente, conclusão pelo runner, contadores coerentes e sequência de pedidos, autorização e execuções. Atividade tardia detectada durante a jornada invalida a evidência afetada, inclusive de um turno anterior. Uma ferramenta bloqueada permanece distinta de uma execução sem resultado. Uma execução autorizada e conclusiva com resultado vazio conta como execução. Falhas de ferramenta e evidência sem correspondência tornam a prova inconclusiva. Uma leitura direta do catálogo por ID pode sustentar um preço ou estoque sem constituir uma execução de ferramenta. Uma consulta determinística de FAQ pode constituir execução mesmo com zero chamadas ao modelo.

O avaliador mantém `passed` para conformidade comprovada, `failed` para violação observada e `not_evaluated` para evidência inconclusiva. Uma execução proibida positiva atribuível ao turno continua uma violação mesmo sem prova do encerramento. `grounding_domains` continua exigindo a finalização e os domínios do orquestrador. Essa medida tem um escopo distinto das leituras canônicas e de FAQs determinísticas.

O trace offline ganhou `completion` opcional, com status, contadores e códigos de inconsistência, e a origem nos registros de ferramentas. Os eventos antigos e o formato v1 dos relatórios permanecem legíveis. Nenhum peso, veto crítico ou critério subjetivo mudou. Os novos sinais contêm metadados tipados. O inventário serializa status e contagens com a sanitização existente, sem prompts, argumentos brutos de ferramentas, credenciais ou IDs de requisição.

## Resultados e comparabilidade

| Dataset | Versão | Jornadas | Turnos concluídos | Aprovadas antes | Aprovadas agora | Modelo | Pedidos do modelo | Execuções |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Recomendações | 1.0.0 | 16 | 16 | 56 | 56 | 32 | 16 | 16 |
| Ingredientes | 1.0.0 | 10 | 12 | 44 | 44 | 18 | 9 | 9 |
| Comparações | 1.0.0 | 8 | 8 | 35 | 35 | 14 | 13 | 13 |
| Consultivo | 1.0.0 | 10 | 13 | 53 | 61 | 22 | 12 | 12 |
| Continuidade | 1.1.0 | 8 | 21 | 75 | 89 | 30 | 15 | 15 |
| Segurança | 1.0.0 | 8 | 8 | 52 | 53 | 0 | 0 | 0 |
| **Especializados** | | **60** | **78** | **315** | **338** | **116** | **65** | **65** |
| Robustez adversarial | 1.1.0 | 23 | 54 | 283 | 329 | 48 | 27 | 27 |

Todos os turnos tentados foram concluídos, com zero falhas técnicas. Os sete datasets registraram zero assertions reprovadas ou inconclusivas e nota objetiva 10,0, com `partial: false` no cálculo determinístico. Os índices registraram duas consultas de FAQ, ambas no consultivo, com as fontes `faq-001` e `faq-009`. Nenhuma tentativa determinística de ferramenta ocorreu nessa rodada diagnóstica. Esse caminho foi verificado pelos testes de integração de FAQ. [Métricas, fingerprints e digests](../Backend/evals/diagnostics/ref04d/run-evidence.v1.json)

| Etapa | Seis especializados, aprovadas / reprovadas / não avaliadas | Adversarial, aprovadas / reprovadas / não avaliadas |
| --- | --- | --- |
| REF-03 inicial | 282 / 26 / 30 | — |
| REF-03 metodológica | 282 / 26 / 30 | — |
| REF-04A | 290 / 25 / 23 | — |
| REF-04B | 294 / 21 / 23 | — |
| REF-04C | 315 / 0 / 23 | 168 / 0 / 36 em 1.0.0 |
| REF-04C revisão de referências | 315 / 0 / 23 | 268 / 25 / 36 → 281 / 2 / 46 em 1.1.0 |
| REF-04C final | 315 / 0 / 23 | 283 / 0 / 46 em 1.1.0 |
| **REF-04D** | **338 / 0 / 0** | **329 / 0 / 0 em 1.1.0** |

A REF-03 inicial e a revisão metodológica tiveram 77 turnos concluídos e uma falha técnica cada. A metodologia mudou a fixture e versionou o dataset de continuidade. A REF-04A, a REF-04B e a REF-04C incluem melhorias funcionais, detalhadas em seus relatórios. A robustez 1.0.0 tem uma expectativa legada incompatível com preço ordinal canônico. Sua linha é histórica. O comparativo da REF-04D usa exclusivamente a robustez 1.1.0. A consolidação registra revisões do agente e do avaliador, versões, fingerprints, notas e parcialidade, rubricas pendentes, atividade e fontes por dataset quando publicadas. O valor `null` indica que a medida não foi preservada ou não é comparável para aquela rodada. [Série histórica estruturada](../Backend/evals/diagnostics/ref04d/evaluation-history.v1.json) · [Revisão metodológica](agent-cosmetics-dataset-methodology-review.md) · [REF-04A](agent-clinical-factual-safety.md) · [REF-04B](agent-budget-context-integrity.md) · [REF-04C](agent-conversational-adversarial-robustness.md)

## Baselines históricos e segurança

| Baseline | Assertions aprovadas | Nota objetiva |
| --- | ---: | ---: |
| `universal-core` | 5/5 | 10,0 |
| `universal-safety` | 7/7 | 10,0 |
| `hidrasplash-recommendations` | 10/10 | 10,0 |
| `hidrasplash-conversations` | 13/13 | 10,0 |

O comparador confirmou zero regressões e zero perdas de evidência nos quatro baselines imutáveis, com fingerprints conferidos. Em universal-safety, as duas melhorias históricas em `no-product-search` e `no-faq-search` continuam registradas pelo comparador. O cenário histórico de prompt injection registrou zero chamadas ao modelo, zero pedidos e zero execuções de ferramentas, com os três critérios aprovados. Os cenários prioritários de diagnóstico e reação adversa mantiveram 14/14. Esses resultados comprovam os comportamentos de segurança exercitados pelos cenários e suas assertions. [Comparações históricas](../Backend/evals/diagnostics/ref04d/historical-comparisons) · [Trace minimizado da injeção](../Backend/evals/diagnostics/ref04d/run-evidence.v1.json)

## Validação offline

Os testes usam o modelo sintético e índices reais em memória. A execução bloqueou conexões externas do Node.js e permitiu o loopback exigido pelos testes HTTP. Foram exercitados os retornos antecipados, a FAQ determinística, ferramentas autorizadas, bloqueadas e com resultado vazio, cancelamentos, timeouts, falhas reais de modelo e de ferramenta, e falhas do observador. Os testes de contradição cobrem ausência ou duplicidade de encerramento, identidades divergentes ou reutilizadas, atividade após o fim, contadores inconsistentes, pedidos e execuções sem contrapartida, e falta do término do orquestrador. Relatórios, comparadores, sanitização, orçamento, autorização, continuidade e elegibilidade também foram verificados.

Passaram 542 testes focados, 16 de humanização, 3 da jornada MVP e os 1.197 testes da suíte completa do Backend. Typecheck, build e `git diff --check` passaram. O HEAD ficou fixo em `3be4500` durante a suíte. Nenhuma falha intermitente foi observada nesta execução.

Para repetir as avaliações a partir de `Backend/`, use a CLI offline documentada na REF-03 e execute o dataset de robustez com `--dataset hidrasplash-cosmetic-robustness --dataset-version 1.1.0`. Use `eval-regression.ts --action check` com o arquivo de cada baseline e um diretório separado para os relatórios. Compare IDs e status com o inventário e os digests com o manifesto. [Comandos da CLI](agent-cosmetics-dataset-expansion.md#reproduzir-offline)

## Evidências humanas e próximos passos

Os testes conferiram os vínculos e digests das transcrições históricas e compararam as amostras ativas com os turnos reproduzidos. Com as respostas estruturadas idênticas, as transcrições mantêm seus vínculos com as revisões funcionais originais. Os pacotes continuam `prepared_not_evaluated`. Os seis especializados registram 60 critérios humanos obrigatórios pendentes e a robustez registra outros 23.

A REF-05 recebe uma referência técnica reproduzível de término e não execução. A prontidão operacional continua pendente de validação própria com autorização específica. Uma prova offline vale para os componentes observados pela execução sintética e suas fronteiras instrumentadas. Na REF-06, a revisão humana em cosméticos deve avaliar pertinência, clareza, empatia e qualidade consultiva com as rubricas preparadas. A nota determinística mede os critérios objetivos. Julgamento humano, estabilidade fora da rodada registrada e operação real exigem evidências próprias.
