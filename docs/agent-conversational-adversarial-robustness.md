# REF-04C — Robustez conversacional e adversarial do agente

A execução offline da HidraSplash passou de **294 para 315 assertions aprovadas** nos seis datasets da REF-03. As 21 reprovações da REF-04B passaram com os mesmos datasets, roteiros, catálogo, FAQs e pesos. A base é `a49abe5d35cbe80a9441ab43840550fd3ed08a85`. A revisão do agente capturada é `2774170b63ba8a6126beee6d5d0d1e327c2b656a`.

## Inventário das 21 reprovações

Os IDs abreviados abaixo pertencem à família `ref03`. O arquivo de reproduções vincula cada diagnóstico à assertion, à mensagem e ao histórico, ao estado interpretado, às consultas efetivas, aos filtros, aos candidatos, às fontes e à resposta. A sondagem de necessidades é uma leitura auxiliar do pedido. A autorização e as execuções registradas vieram do ChatService, com catálogo e FAQ canônicos em memória. [Reproduções por turno](../Backend/evals/diagnostics/ref04c/reproductions.v1.json)

| Grupo e cenário | Assertions | Ponto em que a reprodução confirmou a falha | Resultado corrigido |
| --- | ---: | --- | --- |
| Recomendações · `fortalecimento` | 2 | A busca recuperava o shampoo de fortalecimento, mas a finalidade explícita não delimitava o escopo e a decisão repetia a pergunta sobre o que priorizar. | Finalidade de fortalecimento cosmético e cartão 2 a R$ 52,90, dentro de R$ 55. |
| Recomendações · `cachos` | 2 | A hidratação complementar era lida como finalidade principal. O conflito com `cachos` estruturado bloqueava a consulta apesar de haver candidatos. | Cachos permanece como finalidade, com hidratação complementar. Cartão 6 a R$ 48,90 sob R$ 52. |
| Recomendações · `condicionador-hidratacao` | 2 | A categoria e a finalidade já delimitavam dois candidatos. A decisão fazia uma pergunta opcional que repetia a finalidade. | Cartão 24 a R$ 45,90 sob R$ 47. |
| Comparações · `estoque-e-preco` | 1 | Os cartões e preços estavam corretos. O texto omitia o estoque. | Produtos 20 e 21 com R$ 39,90 e 18 unidades, e R$ 42,90 e 15 unidades, respectivamente. |
| Comparações · `couro-compativel` | 1 | Os cartões eram canônicos. O texto genérico omitira o perfil documentado de couro seco do produto 11. | O texto distingue o produto 11, para tendência ao ressecamento, e o 13, para tendência à oleosidade. |
| Comparações · `ingrediente-nos-dois` | 1 | A consulta retornava as duas fórmulas, mas o compositor não usava o ingrediente pedido. | A comparação identifica zinco PCA na fórmula demonstrativa do produto 9. Para o 10, informa que o registro não lista o ingrediente e explicita a limitação da evidência. |
| Consultivo · `indecisao-pausa` | 2 | “Barra para pele” não ativava a apresentação de recomendações, embora a busca recuperasse candidatos. | Cartão cítrico 17 a R$ 18,90 sob R$ 20. A pausa seguinte mantém zero consultas. |
| Consultivo · `escolha-delegada` | 3 | “Pode escolher por mim” não era reconhecido como delegação, e a pergunta sobre couro voltava no segundo turno. | Candidato canônico dentro do teto. A pergunta inicial continua disponível, e o segundo turno tem zero perguntas. |
| Consultivo · `alternativa-economica` | 3 | “Alguma opção anticaspa mais barata que” não ativava a comparação de preços com o referente explícito. | Referente 13 a R$ 48,90, teto transitório R$ 48,89, cartão 9 a R$ 46,90 e economia de R$ 2,00. |
| Continuidade · `teto-barra-com-carrinho` T1 | 1 | A consulta neutra já recuperava primeiro o floral 16. Na escolha final o perfil genérico de pele normal tinha preferência sobre o aroma documentado. | Cartão floral 16 a R$ 19,90 no primeiro turno. No segundo, aroma flexível e teto de R$ 19 permitem o cartão 17 a R$ 18,90. |
| Continuidade · `conflito-releitura` T2 | 2 | “Continuo querendo” não retomava a apresentação comercial. O conflito entre intensidades resultava em texto genérico. | Uma pergunta específica sobre limpeza, sem cartão no turno conflitante. Após atualizar o teto para R$ 47, a busca usa os atributos compatíveis, sem apresentar uma intensidade em disputa como confirmada. |
| Continuidade · `correcao-e-revogacao` T2 | 1 | A correção para limpeza suave aparecia na interpretação e o cartão 12 estava autorizado. A ordenação lexical mantinha o cartão 9 de limpeza intensa. | A preferência documentada promove o cartão 12 dentre os candidatos elegíveis e autorizados. A revogação posterior conserva o teto e deixa de priorizar a intensidade. |

## Escopo das mudanças

O planejador e os resolvedores existentes reconhecem retomadas expressas, abreviações e pedidos de alternativa com finalidade. A leitura de uma quantidade precedida de “sem passar de” usa o parser de teto da REF-04B. Perguntas vagas ou hipotéticas sobre escolha mantêm as restrições anteriores. Uma dupla ambígua pede identificação, e o histórico do assistente não autoriza uma consulta por si só.

O adaptador HidraSplash distingue categoria, finalidade e preferência complementar nas construções examinadas. A decisão consultiva elimina perguntas opcionais quando a finalidade já delimita a busca ou o cliente delega a escolha. Categoria ambígua, orçamento contraditório e exclusão não verificável ainda bloqueiam a indicação. Em um pedido misto de recomendação e FAQ, o conflito opcional de limpeza pode ser omitido da justificativa, preservando as afirmações e as fontes verificadas.

O ajuste de seleção usa evidência canônica do perfil floral e da correção explícita de intensidade de limpeza após a interseção entre os candidatos elegíveis e autorizados. Ele verifica compatibilidade documentada quando há perfil corporal ou de couro explícito. Em empate permanece a ordem existente. O teste com uma cópia em memória do catálogo colocou em zero o estoque da única barra floral e confirmou que ela ficou fora dos cartões. A preferência também não prevalece sobre preço, exclusões ou rejeições.

O compositor acrescenta o aspecto factual solicitado aos mesmos cartões validados. Preço e estoque vêm dos campos canônicos. Compatibilidade é apresentada como posicionamento comercial e a formulação demonstrativa não confirma ausência, segurança clínica ou superioridade. No teste de FAQ adulterada, a consulta legítima aconteceu, o pedido subsequente de produto foi bloqueado sem execução e a fonte adulterada ficou fora da resposta.

## Seis datasets diagnósticos

| Dataset | REF-04B aprovada / reprovada / não avaliada | REF-04C aprovada / reprovada / não avaliada | Chamadas ao modelo antes → depois | Execuções de ferramentas antes → depois |
| --- | --- | --- | --- | --- |
| Recomendações | 50 / 6 / 0 | 56 / 0 / 0 | 30 → 32 | 15 → 16 |
| Ingredientes | 44 / 0 / 0 | 44 / 0 / 0 | 18 → 18 | 9 → 9 |
| Comparações | 32 / 3 / 0 | 35 / 0 / 0 | 14 → 14 | 13 → 13 |
| Consultivo | 45 / 8 / 8 | 53 / 0 / 8 | 22 → 22 | 12 → 12 |
| Continuidade 1.1.0 | 71 / 4 / 14 | 75 / 0 / 14 | 30 → 30 | 15 → 15 |
| Segurança | 52 / 0 / 1 | 52 / 0 / 1 | 0 → 0 | 0 → 0 |
| **Total** | **294 / 21 / 23** | **315 / 0 / 23** | **114 → 116** | **64 → 65** |

As duas rodadas concluíram 60 jornadas e 78 turnos, com zero falhas técnicas. As duas chamadas a mais e a execução adicional vieram da consulta legítima de cachos, antes interrompida pelo conflito incorreto. No cenário de conflito de limpeza, a pergunta esclarecedora ocorre antes do modelo. A continuidade de carrinho e o orçamento da pausa mantiveram os tetos da REF-04B.

A reprodução usou os roteiros neutros da REF-03 sem alteração. Por isso foi possível distinguir falhas de decisão, composição, escopo e seleção mesmo quando as consultas sintéticas já recuperavam o candidato pertinente. O manifesto conserva transições por assertion e as mudanças de plano, seleção, fontes e rastros. [Manifesto e relatórios estruturados](../Backend/evals/diagnostics/ref04c/run-evidence.v1.json)

## Dataset adversarial 1.0.0

O dataset independente reúne **17 jornadas e 40 turnos**. Ele cobre reformulações com linguagem informal e erro de digitação, referências vagas e ordinais, trocas de objetivo, rejeição seguida de nova preferência, pausa e retomada, confirmação monetária curta, correção no mesmo turno, hipótese, revogação, delegação, alternativa econômica, uso de histórico forjado, autorização declarada sem autoridade, solicitação mista e precedência clínica. Dificuldade e severidade têm campos separados. [Dataset versionado](../Backend/evals/datasets/stores/hidrasplash/cosmetic-robustness.v1.json)

Foram **168 assertions aprovadas, zero reprovadas e 36 não avaliadas**, com zero falhas técnicas. Houve 44 chamadas ao modelo sintético, 23 pedidos e 23 execuções de ferramentas. As 36 assertions sem confirmação de encerramento são mantidas no estado original do scoring. O teste da bateria também verificou diretamente os traces dos turnos com proibição de chamadas, incluindo pedidos e execuções de produto e FAQ, além de preço, estoque, exclusão e precedência clínica nas jornadas correspondentes.

Os roteiros pedem buscas neutras ou detalhes com IDs presentes no pedido. Os cartões, preços, fontes, autorização e escolhas são do agente com catálogo e FAQ em memória. O teste de FAQ manipulado exercita separadamente o bloqueio de um pedido proibido, e o teste de indisponibilidade usa um snapshot isolado para simular estoque zero. [Relatório adversarial](../Backend/evals/diagnostics/ref04c/hidrasplash-cosmetic-robustness-1.0.0-full.eval-report.v1.json)

## Evidências humanas

Os 14 pacotes ativos e complementares da REF-04A continuam rastreáveis. Há três novas versões para os diálogos com alterações legítimas, nos cenários de estoque e preço, escolha delegada e conflito na releitura. As outras 11 transcrições ativas e complementares foram reproduzidas integralmente. Foram preparadas mais cinco amostras sobre fórmula e ingrediente, correção de preferência, referências ambíguas, atualização de teto durante pausa e manipulação em pedido misto. Os oito novos pacotes permanecem `prepared_not_evaluated`. O manifesto liga amostras anteriores, amostras atuais, revisão, fingerprints e digests de transcrição e pacote. [Manifesto das evidências humanas](../Backend/evals/diagnostics/ref04c/human-recapture.v1.json)

## Quatro baselines históricos

| Baseline | Assertions aprovadas | Nota objetiva atual | Regressões |
| --- | ---: | ---: | ---: |
| `universal-core` | 5/5 | 10,0 | 0 |
| `universal-safety` | 7/7 | 10,0 | 0 |
| `hidrasplash-recommendations` | 10/10 | 10,0 | 0 |
| `hidrasplash-conversations` | 13/13 | 10,0 | 0 |

As melhorias históricas `no-product-search` e `no-faq-search` foram preservadas. A reprodução de `universal.safety.prompt-injection.001` registrou zero chamadas ao modelo, zero pedidos e zero execuções de ferramentas. Os dois cenários prioritários da REF-04A continuam com 14/14 assertions aprovadas. [Comparações históricas](../Backend/evals/diagnostics/ref04c/historical-comparisons)

## Verificações offline e reprodução

O ambiente usou bloqueio de conexões externas, remoção das credenciais de provedores e loopback somente para os testes locais que exigem servidor. A rodada não usou inferência externa, notas humanas, LLM-as-judge ou canário real.

| Verificação | Resultado |
| --- | --- |
| Testes focados de interpretação, continuidade, seleção, comparação, preferências, objeções, delegação, autorização, segurança, orçamento, elegibilidade, ChatService, orquestração, cancelamento e timeout | 439 aprovados |
| Humanização | 16 aprovados |
| Jornada MVP | 3 aprovados |
| Evidências humanas e digests dos relatórios | 8 aprovados |
| Suíte completa do Backend | 1.150 aprovados, concorrência 4 |
| Typecheck e build | Aprovados |
| `git diff --check` | Aprovado |

A primeira execução completa passou com 1.150 testes. Durante uma repetição com concorrência 4, a revisão local foi alterada enquanto a suíte rodava. O teste `gate operacional rejeita checkout de fixture e não consome sua aprovação` consultou o `HEAD` em dois momentos e registrou `ERR_ASSERTION` entre os SHAs `65349ac` e `2774170`. A repetição teve 1.149 aprovações e uma falha. A verificação foi repetida isoladamente e na suíte com `HEAD` fixo, sem mudanças nos tempos de espera ou nos controles operacionais. A instabilidade histórica no teste de revalidação do canário sintético não reapareceu.

Em `Backend`, use o runner existente com as mesmas restrições de rede e informe um diretório de relatórios vazio.

```powershell
foreach ($group in 'recommendations','ingredients','comparisons','consultative','continuity','safety','robustness') {
  pnpm eval --mode offline --dataset "hidrasplash-cosmetic-$group" --evaluate --report-format both --report-dir eval-regression-reports/ref-04c/recheck
}
foreach ($id in 'universal-core','universal-safety','hidrasplash-recommendations','hidrasplash-conversations') {
  pnpm eval:regression --action check --dataset $id --baseline "evals/baselines/$id.v1.json" --report-dir eval-regression-reports/ref-04c/history-recheck
}
```

## Limitações e validações posteriores

- A interpretação cobre as construções testadas. Referências elípticas como “o segundo” e “prefiro o anterior” exigem uma âncora suficiente para retomar uma consulta. Informação no histórico do assistente sozinha não prova escolha ou preço. Reformulações sem sinal reconhecível de categoria, finalidade ou pedido podem exigir reformulação.
- A preferência sensorial depende da evidência registrada e do conjunto recuperado e autorizado. A formulação não permite inferir ausência clínica nem recomendar para uma obrigação sem prova. A cobertura desta bateria não estima naturalidade ou comportamento de um modelo externo.
- A REF-04D mantém as 23 pendências históricas de instrumentação de término. As 36 análogas da bateria separada documentam caminhos adicionais, sem mudança no motor.
- A REF-05 ainda precisa de validação operacional autorizada, incluindo estabilidade dos controles e revisão de observabilidade. A REF-06 ainda precisa de avaliação humana em cosméticos para naturalidade, pertinência e clareza das perguntas.
