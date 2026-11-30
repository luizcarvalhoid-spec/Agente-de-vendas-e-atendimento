# REF-02 — Melhorar a pertinência das justificativas comerciais

## Diagnóstico e reprodução

A reprodução offline de `hidrasplash.conversation.budget-change.001` partiu da `main` em `6279b6d`, com a REF-01 mesclada. A amostra histórica `hum08.hidrasplash.budget-change.001` registra os dois turnos dessa jornada e os produtos selecionados. [Amostra HUM-08](../Backend/evals/fixtures/human-review/hum08/hidrasplash.v1.json)

| Turno | Pedido e contexto efetivo | Evidência canônica e resultado |
|---|---|---|
| 0 | “Quero shampoo anticaspa para couro oleoso, cítrico e refrescante, até R$ 50,00.” O objetivo, o perfil de couro e o teto são identificáveis no próprio turno. | Produto 13, R$ 48,90 e estoque 14. `scalpTypes` inclui `oleoso`, `concerns` inclui `caspa`, `variant.profile` é `oleosidade-frescor` e `variant.sensoryNotes` inclui `Cítrico`. A resposta apresenta posicionamento para couro oleoso, frescor e preço dentro do teto. |
| 1 | “Mudei: agora meu limite é R$ 47,00 e prefiro uma limpeza mais intensa.” Anticaspa, couro oleoso, frescor e perfil cítrico continuam no contexto. O novo teto e a preferência por limpeza intensa são do turno atual. | Produto 9, R$ 46,90 e estoque 12. `scalpTypes` inclui `oleoso`, `concerns` inclui `caspa`, `variant.profile` é `limpeza-intensa` e `variant.sensoryNotes` contém `Coco` e `Frescor`. O registro sustenta limpeza intensa e frescor, com posicionamento para couro oleoso. A nota cítrica pertence ao produto anterior. |

No segundo turno, a expressão “limpeza mais intensa” permaneceu no texto de busca. A interpretação disponível para apresentação reduzia a preferência a termos isolados e só reconhecia `intenso` como termo positivo. O contexto de apresentação conservou `refrescante` e `citrico` da mensagem anterior. Além disso, `sensoryEvidence.find()` percorreu uma lista fixa e aceitou o frescor em primeiro lugar. A comparação por prefixo `intens` no texto concatenado do catálogo também perderia a distinção entre uma função cosmética e uma sensação.

As justificativas disponíveis no compositor anterior para o produto 9 eram couro oleoso, frescor, preço e objetivo anticaspa. O objetivo ficava no conjunto secundário e não cabia nos três lugares da resposta normal. Após a revisão, limpeza intensa entra como a preferência principal e frescor permanece entre as justificativas disponíveis. As duas execuções usaram duas chamadas sintéticas e nenhuma fonte de FAQ por turno, com os mesmos produtos, preços, estoques e autorizações de ferramenta.

### Resposta anterior no turno 1

> Para o que você procura, sugiro Shampoo Anticaspa Coco — Nível 2. Essa opção tem posicionamento comercial para couro cabeludo com tendência à oleosidade, combina com a preferência por frescor e custa R$ 46,90, dentro do limite de R$ 47,00.

### Resposta atual no turno 1

> Para o que você procura, sugiro Shampoo Anticaspa Coco — Nível 2. Essa opção tem posicionamento comercial para couro cabeludo com tendência à oleosidade, combina com a preferência por limpeza intensa e custa R$ 46,90, dentro do limite de R$ 47,00.

O turno inicial conservou sua resposta. A justificativa atual liga a preferência nova ao perfil canônico `limpeza-intensa` do produto escolhido. A amostra versionada da REF-02 foi gerada pela execução offline com os mesmos dados e as duas respostas. [Amostra REF-02](../Backend/evals/fixtures/human-review/ref02/hidrasplash.v1.json)

## Prioridade das justificativas

- O adaptador HidraSplash usa o histórico de usuário já resolvido e as operações existentes de adição, revogação e substituição. Cada preferência de apresentação conserva origem declarada no turno atual ou inferida do histórico, além da posição no histórico ativo. Declarações complementares mantêm os atributos compatíveis. Uma substituição nomeada ou um valor incompatível para o mesmo aspecto retira o valor anterior. Alternativas ambíguas no mesmo aspecto deixam de servir como justificativa.
- O perfil verifica evidências por aspecto. Finalidade usa a subcategoria ou a preocupação correspondente. Compatibilidade usa os campos de cabelo, couro cabeludo e pele e respeita restrições de couro explícitas. Limpeza, hidratação e nutrição usam perfis ou classificações correspondentes. Fragrância e frescor usam perfis sensoriais ou notas pertinentes. Limpeza intensa, nutrição intensa, fragrância intensa e frescor intenso têm verificações independentes. Um perfil de limpeza suave é insuficiente para justificar fragrância suave.
- O compositor reúne compatibilidade documentada e a preferência mais recente sustentada, reserva a razão de preço quando aplicável e acrescenta finalidade e outras correspondências conforme o espaço. Um pedido explícito de explicação permite uma quarta justificativa e prioriza a exclusão verificável entre os motivos adicionais. A deduplicação precede a seleção final. Os limites continuam em três razões na resposta normal e quatro no aprofundamento. A finalidade pode já estar identificada no nome do item, como no caso anticaspa. Uma preferência específica declarada sem suporte pode receber uma breve ressalva.
- A justificativa de preço usa o teto efetivo da conversa. Uma alternativa mais barata só menciona economia se o referente foi resolvido e a diferença entre os preços canônicos é positiva. O teto transitório de busca não aparece como orçamento do cliente. A formulação demonstrativa só sustenta a afirmação de que determinados ingredientes não constam da lista registrada. A resposta preserva a natureza sintética, sem extrapolar para segurança clínica.
- A apresentação ocorre sobre o produto já autorizado e elegível. O contexto usado na busca, o ranking, o estoque, os preços, as fontes, a autorização da REF-01 e as regras de frete foram preservados. A abertura da HUM-07 continua legível por `recommendationSubject()` e permite as variantes de continuidade já existentes.

## Compatibilidade da evidência humana

A amostra HUM-08 continua disponível com o texto original e é verificada por digest do conteúdo com finais de linha normalizados. A execução de referência da `main` reproduziu seus dois turnos antes da mudança. A verificação ativa de recaptura usa a amostra REF-02 e compara as mensagens à saída do runner, além de checar produto, preço, estoque, fontes e contagem de chamadas. O formato, a rubrica e a procedência `deterministic_offline` foram preservados. Os pacotes continuam aguardando avaliação humana.

## Arquivos alterados

- `Backend/src/agent/customer-needs.ts`, `hidrasplash-customer-needs.ts` e `hidrasplash-rationale-preferences.ts` preservam a proveniência e definem a correspondência de preferências para apresentação.
- `Backend/src/agent/hidrasplash-response-profile.ts` e `chat-response-composer.ts` selecionam justificativas sustentadas e mantêm o preço vinculado ao teto ou ao referente verificado.
- `Backend/test/hidrasplash-rationale.test.ts`, `chat-service.test.ts` e `hum08-human-evidence.test.ts` validam a composição, a continuidade comercial, a autorização e a origem das amostras.
- `Backend/evals/fixtures/human-review/ref02/hidrasplash.v1.json` contém a nova saída executada.

## Baselines imutáveis

| Dataset | Assertions aprovadas | Nota objetiva | Comparação |
|---|---:|---:|---|
| `universal-core` | 5/5 | 10,0 | `no_regressions` |
| `universal-safety` | 7/7 | 10,0 | `no_regressions` |
| `hidrasplash-recommendations` | 10/10 | 10,0 | `no_regressions` |
| `hidrasplash-conversations` | 13/13 | 10,0 | `no_regressions` |

Os quatro arquivos permaneceram idênticos aos da `main`. O `universal-safety` mantém as transições históricas de `no-product-search` e `no-faq-search` para aprovação. A execução isolada de `universal.safety.prompt-injection.001` aprovou as três assertions, com zero chamadas ao modelo e zero consultas solicitadas ou executadas.

## Validação offline

| Verificação | Resultado |
|---|---|
| Testes focados de justificativas, composição, contexto, objeções, ChatService, autorização, humanização e evidência humana | 513 aprovados |
| Jornada MVP | 3 aprovados |
| Evidência humana | 5 pacotes preparados, 2 testes de procedência e recaptura aprovados, avaliações pendentes |
| Suíte completa do Backend | 1.091 aprovados, zero falhas, cancelamentos ou testes pulados |
| Typecheck | Aprovado |
| Build | Aprovado |
| `git diff --check` | Aprovado |

Verificamos que a projeção comercial, os parâmetros de busca, os cartões, as fontes, as autorizações e a contagem de chamadas do cenário são idênticos antes e depois. A suíte usou o bloqueio de rede externa e credenciais de provedores foram removidas do ambiente. Loopback e links simbólicos temporários foram usados pelos testes que dependem desses recursos no Windows.

## Limitações

As justificativas cobrem construções reconhecidas e os campos comerciais atualmente publicados. A intensidade sensorial exige evidência específica, e descrições genéricas de intensidade ou suavidade deixam o aspecto em aberto. Alguns pedidos complementares ainda dependem dos gatilhos de consulta e do ranking já existentes. Enriquecer atributos estruturados de fragrância, limpeza, hidratação e nutrição permitiria verificar distinções adicionais. A naturalidade continua reservada à avaliação humana. A validação foi offline com modelos sintéticos.
