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

## Revisão da integridade semântica

### Reproduções em `3915b13`

| Declaração | Resultado reproduzido antes da revisão | Resultado atual |
|---|---|---|
| “Prefiro limpeza intensa.” | Limpeza intensa declarada | Limpeza intensa declarada |
| “Não gosto de limpeza intensa.”, “Não quero uma limpeza intensa.” e “Não prefiro limpeza intensa.” | Limpeza intensa removida, mesmo quando constava do histórico | Proteção preservada. A exclusão obrigatória sem comprovação continua no fluxo de esclarecimento |
| “Não gosto de fragrância intensa.” | Fragrância intensa removida | Proteção preservada, com limpeza e frescor tratados separadamente |
| “Talvez eu prefira limpeza intensa.” | Preferência incerta, sem justificativa positiva de limpeza | Proteção preservada |
| “Se for necessário, prefiro limpeza intensa.” | Limpeza intensa registrada como declarada e depois reconstituída como histórica | A cláusula condicional não estabelece uma preferência confirmada. Frescor independente permanece disponível |
| “Prefiro limpeza intensa ou suave.” | Nenhum dos perfis de limpeza confirmado | Proteção preservada na releitura histórica |
| “Prefiro limpeza intensa e limpeza suave.” | Limpeza suave escolhida pela ordem das entradas | Os dois perfis de limpeza ficam sem confirmação, inclusive no próximo turno |
| “Prefiro limpeza intensa. Na verdade, suave.” | Limpeza intensa mantida | Limpeza suave declarada por referência ao aspecto de limpeza na frase anterior do mesmo turno |
| “Agora prefiro limpeza suave em vez de intensa.” | Limpeza suave substitui a intensa | Substituição preservada |
| “Prefiro limpeza intensa e frescor.” | As duas preferências mantidas | As duas preferências mantidas com suas origens |

A interpretação continua usando a declaração sanitizada e as exclusões do adaptador. A etapa de apresentação distingue as cláusulas condicionais das declarações afirmativas. O resolvedor com predicado de conflito avalia o conjunto de adições de um turno antes de registrar as entradas. Alternativas e conflitos retiram a evidência correspondente do conjunto efetivo, sem promover uma delas pela ordem. Uma correção explícita pode resolver um perfil quando seu aspecto está identificado no próprio turno.

### Ressalvas e evidência canônica

A ressalva depende da função da preferência e de sua evidência no turno atual. A ausência de evidência para um perfil específico, como limpeza, fragrância ou frescor intensos, pode receber uma ressalva. Hidratação e nutrição entram nessa seleção quando nenhuma preferência atual já foi confirmada. Cítrico e herbal podem fundamentar a recomendação quando sustentados. Sua ausência, por si só, não acrescenta uma ressalva. A composição limita a saída a uma ressalva, formulada como ausência de confirmação no catálogo.

Para o produto 16, `variant.profile = floral-suave` descreve o perfil floral suave. As notas `Floral` e `Lavanda` identificam a família sensorial. A evidência específica da fragrância vem do benefício canônico “Oferece sensação de limpeza com aroma suave.” O compositor exige essa confirmação explícita junto ao perfil ou uma nota canônica que declare aroma ou fragrância suave. Os testes retiram o benefício para demonstrar que o código do perfil, sozinho, não libera a justificativa de fragrância. O perfil de limpeza continua vinculado às classificações correspondentes. [Catálogo canônico](../Backend/content/catalog/products.json)

As jornadas verificam a releitura após o conflito, o produto 9 a R$ 46,90 com estoque 12, a elegibilidade por exclusão de niacinamida, o escopo autorizado, a fonte verificada de prazo, o aviso demonstrativo e as chamadas ao modelo. A amostra histórica HUM-08 mantém o digest original. A recaptura da REF-02 coincide com a amostra publicada, inclusive a justificativa de limpeza intensa do produto 9 e as duas chamadas por turno.

### Validação offline da revisão

| Verificação | Resultado |
|---|---|
| Testes focados de justificativas, interpretação, contexto, ChatService, autorização, humanização e evidência humana | 526 aprovados |
| Jornada MVP | 3 aprovados |
| Suíte completa do Backend | 1.104 aprovados, sem falhas, cancelamentos ou testes pulados |
| Typecheck | Aprovado |
| Build | Aprovado |
| `git diff --check` | Aprovado |
| Quatro baselines imutáveis | 35/35 assertions e `no_regressions` nos quatro datasets |

O cenário canônico de segurança permaneceu com zero chamadas ao modelo e zero execuções de ferramentas. As duas amostras versionadas foram preservadas byte a byte, e a recaptura atual passou sob a mesma rubrica, com a avaliação humana pendente. A confirmação usou apenas modelos sintéticos em rede externa bloqueada.

## Limitações

As justificativas cobrem construções reconhecidas e os campos comerciais atualmente publicados. A intensidade sensorial exige evidência específica. Uma correção abreviada como “na verdade, suave” depende de um aspecto único na cláusula anterior do mesmo turno. Descrições isoladas de intensidade ou suavidade deixam o aspecto em aberto. Alguns pedidos complementares ainda dependem dos gatilhos de consulta e do ranking já existentes. Enriquecer atributos estruturados de fragrância, limpeza, hidratação e nutrição permitiria verificar distinções adicionais. A naturalidade continua reservada à avaliação humana. A validação foi offline com modelos sintéticos.
