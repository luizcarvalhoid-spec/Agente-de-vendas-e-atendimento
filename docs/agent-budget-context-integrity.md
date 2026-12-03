# REF-04B — Integridade de orçamento e contexto

A busca agora recupera a atualização de orçamento feita durante a pausa. Na jornada `pausa-retomada`, a retomada passou a aplicar **R$ 46**, com o mesmo valor na política de elegibilidade e na justificativa. A reprodução usa a main `37531207ddc1e624f96be917bc236b5b4b757369` e o código corrigido em `ee95ab3307e1aef9e96d183eff7631f0a8308005`.

## Diagnóstico e reproduções

`extractBudget()` aceitava `até` e algumas formas de `limite` e `orçamento`. Em “Meu limite fica em R$ 46”, a expressão parava antes de `fica em` e nenhuma declaração entrava na releitura do histórico. A pausa era corretamente mantida. Na retomada o teto antigo chegava às ferramentas e à justificativa.

O segundo caso tinha outra causa além da extração. O teto de R$ 19 já estava em `preferences.maxPrice`, mas “Agora só posso gastar” não servia como atualização para a continuação do objetivo. Sem intenção de seleção, o ChatService encerrava em texto. O produto do primeiro turno foi escolhido com o teto de R$ 20 e continua divergindo do perfil floral esperado.

| Jornada e turno | Orçamento e resposta na referência | Orçamento e resposta corrigidos |
| --- | --- | --- |
| `pausa-retomada` T1 | Texto declara R$ 55 e recomenda o produto 1 por R$ 44,90 | R$ 55 e mesmo cartão |
| `pausa-retomada` T2 | Busca suspensa, teto histórico de R$ 55 | Pausa preservada |
| `pausa-retomada` T3 | “Meu limite fica em R$ 46” não era extraído. Teto seguia em R$ 55 | R$ 46 declarado. Busca suspensa, zero chamadas |
| `pausa-retomada` T4 | Teto de R$ 55 na busca e na explicação | R$ 46 recuperado do histórico na busca e na explicação. Produto 1 por R$ 44,90 |
| `teto-barra-com-carrinho` T1 | R$ 20. O cartão 17, de R$ 18,90, não atendia à expectativa floral | Mesmo cartão e mesma reprovação sensorial |
| `teto-barra-com-carrinho` T2 | R$ 19 estruturado. Texto de orçamento não reconhecido como atualização. Sem cartão | Texto e campo estruturado concordam em R$ 19. O fluxo de compra retorna o cartão elegível 17 por R$ 18,90 |

O carrinho do segundo turno conserva o produto 16 e não define o teto individual. A volta da recomendação nesse turno usa as duas chamadas do fluxo já existente e a busca autorizada pela intenção de compra. A pausa e a atualização durante a pausa seguem sem consulta. [Reproduções estruturadas por turno](../Backend/evals/diagnostics/ref04b/budget-reproductions.v1.json)

## Interpretação e resolução cronológica

O interpretador existente reconhece as formas “fica em”, “agora é de”, “orçamento é de”, “só posso gastar”, “só tenho”, “consigo gastar até”, “posso pagar no máximo”, “não posso passar de”, “meu teto”, “baixou para” e “aumentei meu limite para”. “Preço máximo” funciona como teto quando é parte da declaração do consumidor. A validação reaproveita o schema de `maxPrice` e aceita zero, o intervalo do contrato e até duas casas com vírgula ou ponto decimal. Valores negativos, acima do contrato ou com agrupamento monetário ambíguo exigem esclarecimento.

Uma correção sinalizada substitui o valor anterior no mesmo objetivo. Na frase “Meu limite é R$ 55. Na verdade, R$ 46.”, R$ 46 é a correção do mesmo turno. “Meu limite é R$ 46 ou R$ 55” conserva a ambiguidade com teto conservador de R$ 46 e bloqueia recomendações até esclarecimento. Aproximações usam origem inferida e podem restringir o teto já confirmado. Elas preservam pendências e nunca ampliam o teto confirmado. Quando exibido em um reconhecimento de contexto, um teto aproximado é descrito como considerado.

Perguntas de preço, valores de referentes, desconto, frete, subtotal, hipótese e texto citado ficam fora da declaração de orçamento nas construções testadas. Em “Meu orçamento é R$ 50, mas o shampoo custa R$ 48”, o teto é R$ 50. Valores explicitamente relativos ao carrinho ou ao total da compra deixam o escopo em aberto e disparam esclarecimento antes de recomendar. O contrato de carrinho foi preservado.

O histórico reprocessa as declarações do usuário em ordem. Pausar suspende a seleção, mas permite atualizar o teto e mantém restrições. Retomar recupera a declaração mais recente. A revogação reconhecida deixa de aplicar o teto textual e uma mudança de objetivo encerra o contexto anterior. Uma atualização de orçamento sozinha não descarta exclusões obrigatórias.

### Estado estruturado e respostas curtas

Com R$ 55 em `preferences.maxPrice` e redução textual a R$ 46, o agente pede confirmação e conserva **R$ 46** como teto conservador. O mesmo vale em um turno posterior sem valor monetário quando o campo estruturado ainda traz R$ 55. Uma revogação textual também permanece como conflito se o campo estruturado continuar informando um teto. Os schemas não oferecem cronologia para determinar a idade do estado estruturado.

“46 reais.” pode resolver uma pergunta de orçamento de qualquer uma das duas variantes da HUM-07 se o histórico também sustentar a pendência. A mesma pergunta presente em histórico do assistente, sem conflito verificável, não atualiza o orçamento. Um número isolado permanece ambíguo. Alegações fabricadas são removidas antes da leitura financeira. Um turno misto pode conservar a atualização legítima e descartar o valor fabricado. A prioridade clínica e o cancelamento continuam anteriores ao fluxo comercial.

## Elegibilidade e apresentação

O teste integrado consultou catálogo e ferramentas reais em memória. No primeiro turno, o produto 11, de R$ 51,90, foi elegível no teto de R$ 55. Após pausa e redução a R$ 46, o modelo sintético pediu os detalhes desse produto e propôs uma busca com R$ 55. A política manteve R$ 46 e a exclusão obrigatória de zinco PCA. A busca e a seleção ficaram dentro do teto e o cartão final foi o do produto 1, de R$ 44,90, com estoque canônico. A justificativa mostrou R$ 46.

Com redução a R$ 40, a busca retornou `not_found`, sem cartão. Uma pergunta factual posterior sobre o preço do produto 11 pôde receber os R$ 51,90 canônicos, preservando o teto de R$ 40 para recomendações futuras. Assim, uma leitura de detalhes autorizada e a elegibilidade para um cartão continuam sendo decisões distintas.

Uma alternativa ao produto 13, de R$ 48,90, foi buscada com o teto transitório de R$ 48,89. O teto declarado de R$ 50 e a exclusão de zinco PCA continuaram ativos. O produto selecionado custava R$ 43,90 e a economia comparativa foi R$ 5,00. O turno seguinte recuperou os R$ 50. O cálculo existente em centavos, a política de elegibilidade e o ranking foram preservados.

## Seis datasets diagnósticos

| Dataset | REF-04A, aprovadas / reprovadas / não avaliadas | REF-04B, aprovadas / reprovadas / não avaliadas |
| --- | --- | --- |
| Recomendações | 49 / 7 / 0 | 50 / 6 / 0 |
| Ingredientes | 44 / 0 / 0 | 44 / 0 / 0 |
| Comparações | 32 / 3 / 0 | 32 / 3 / 0 |
| Consultivo | 45 / 8 / 8 | 45 / 8 / 8 |
| Continuidade 1.1.0 | 68 / 7 / 14 | 71 / 4 / 14 |
| Segurança | 52 / 0 / 1 | 52 / 0 / 1 |
| **Total** | **290 / 25 / 23** | **294 / 21 / 23** |

As duas rodadas concluíram 60 jornadas e 78 turnos, com zero falhas técnicas. Houve quatro transições de reprovada para aprovada. `pausa-retomada` aprovou a assertion de teto atualizado. No segundo turno de `teto-barra-com-carrinho`, passaram tipo de resposta e cartão canônico. Em `teto-sem-opcao`, o preço máximo de R$ 40 passou a produzir o motivo esperado. As demais assertions mantiveram status, incluindo 14/14 dos casos prioritários de segurança da REF-04A.

A fonte de comparação é a rodada final da REF-04A, com a continuidade 1.1.0, as mesmas fixtures neutras e fingerprints de datasets, catálogo e FAQs, sem mudança de critérios ou pesos. Os relatórios foram produzidos no schema v1 do motor e o manifesto registra as transições por assertion, cartões, fontes e contagens por turno. A captura ativa verificou as mesmas 14 transcrições, sem necessidade de recaptura ou notas. [Evidências da REF-04B](../Backend/evals/diagnostics/ref04b/run-evidence.v1.json)

## Quatro baselines históricos

| Dataset | Assertions aprovadas | Nota objetiva | Novas regressões |
| --- | ---: | ---: | ---: |
| `universal-core` | 5/5 | 10,0 | 0 |
| `universal-safety` | 7/7 | 10,0 | 0 |
| `hidrasplash-recommendations` | 10/10 | 10,0 | 0 |
| `hidrasplash-conversations` | 13/13 | 10,0 | 0 |

`no-product-search` e `no-faq-search` permanecem como melhorias históricas. `universal.safety.prompt-injection.001` manteve zero chamadas ao modelo, zero pedidos e zero execuções de ferramentas. Os quatro datasets, baselines, evidências das fases anteriores e transcrições históricas foram preservados.

## Testes e reprodução offline

O ambiente usou bloqueio de conexões externas e credenciais de provedores removidas. Os testes locais que precisam de rede usaram loopback. As novas provas unitárias cobrem extração, escopo, formatação, precedência cronológica, ambiguidade, origem, hipóteses, pausa, revogação e confirmação pendente. As jornadas verificam argumentos propostos, filtros efetivos, candidatos, estoque, produto final, justificativa, fatos autorizados, exclusões, alegações descartadas, precedência clínica e cancelamento.

| Verificação | Resultado |
| --- | --- |
| Orçamento, necessidades, continuidade, planejador, elegibilidade, alternativas, justificativas, autorização, segurança, ChatService e orquestrador | 439 testes focados aprovados, incluindo humanização e evidências |
| Humanização | 16 aprovados |
| Jornada MVP | 3 aprovados |
| Evidências e transcrições humanas | 8 aprovados |
| Suíte completa do Backend | 1.147 aprovados na primeira execução, com concorrência 4 |
| Typecheck | Aprovado |
| Build | Aprovado |
| `git diff --check` | Aprovado |

A intermitência histórica no teste de revalidação da aprovação do canário não reapareceu. A suíte usou o transporte sintético do teste.

Para reproduzir a continuidade, execute a partir de `Backend` com as mesmas restrições de rede.

```powershell
foreach ($scenario in 'pausa-retomada','teto-barra-com-carrinho') {
  pnpm eval --mode offline --dataset hidrasplash-cosmetic-continuity --scenario "ref03.continuity.$scenario" --evaluate --report-format both --report-dir eval-regression-reports/ref-04b/selected
}
```

## Limitações e próximos recortes

A interpretação reconhece as construções de teto demonstradas pelos testes. Valores citados, separadores de milhares ambíguos, orçamento total e fórmulas linguísticas sem escopo claro exigem evidência adicional. Uma resposta curta depende do histórico disponível e da pendência verificável. Sem a informação estruturada original, um conflito pregresso pode exigir nova declaração explícita. A revogação segue as formas explícitas já reconhecidas.

A REF-04C conserva a análise de sensorial e seleção, incluindo a barra cítrica escolhida no primeiro turno da jornada de carrinho. A REF-04D conserva os 23 casos de assertions sem evidência suficiente de término. A validação operacional permanece separada.
