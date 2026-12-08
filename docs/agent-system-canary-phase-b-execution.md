# REF-05A.3 — Prova de isolamento da unidade de sistema

**GO técnico parcial. NO-GO operacional.** A unidade de sistema iniciou no WSL2 com UID/GID dedicado, capacidades zeradas, `NoNewPrivs` e o cgroup esperado. A sonda recusou a montagem da credencial sintética e encerrou com código 1. Esse ponto interrompeu a rodada antes dos testes adicionais de acesso e ciclo de vida. A reversão foi concluída e conferida por um segundo inventário. [Evidência das duas tentativas](../Backend/evals/diagnostics/ref05a-phase-b/phase-b-evidence.v1.json)

## Escopo autorizado e inventário

A referência da main foi `b1055ee78e9c42085cf0f41b2bc456fba3e9b361`. O release efetivamente usado foi `97245bbf4e78b3bfc5c646e33b4fe5a9a4a83883`, que acrescenta verificações sintéticas à sonda de diagnóstico. O arquivo `openrouter-canary.service` permaneceu idêntico ao aprovado na main. Sua cópia instalada foi verificada com `systemd-analyze verify` e carregada como `static`, sem habilitação no boot. O código de produção e o gate do canário permaneceram intactos. [Unidade utilizada](../Backend/evals/diagnostics/ref05a-system/openrouter-canary.service)

O inventário confirmou Ubuntu 26.04 LTS, WSL2 em NAT, kernel `6.18.33.2-microsoft-standard-WSL2`, PID 1 systemd 259.5 e cgroup v2. O gerenciador de sistema estava em execução. O filesystem de `/opt` era ext4, com 997.743.704 KiB livres e 3.233.820 KiB de memória disponível. A conta, o grupo, UID/GID 875, a unidade, drop-ins, caminhos de relatório, credencial, release e registro operacional estavam ausentes. O checkout Windows isolado tinha as dependências do Backend instaladas pelo lockfile a partir do cache. No Ubuntu, Node Linux não estava disponível no PATH. O release ext4 recebeu um clone Git local com revisão fixa, uma cópia sintética do lock instalado e um marcador de runtime não executável. Assim, a prova Linux cobre mounts e permissões desses artefatos. A instalação funcional de Node e dependências no Linux continua pendente.

Antes da primeira operação administrativa foram registrados a revisão do bundle, seu digest, o usuário/grupo, os caminhos, a origem da unidade, o estado inicial, os comandos permitidos e o plano de parada e reversão. A rodada atuou sobre a conta, a unidade e as árvores descartáveis inventariadas. O procedimento não configurou firewall, DNS, proxy, rotas, exceção HTTPS ou registro operacional. [Manifesto da operação](../Backend/evals/diagnostics/ref05a-phase-b/operation-plan.v1.json) · [Executor e reversão](../Backend/evals/diagnostics/ref05a-phase-b/run_phase_b.py)

## Tentativas e causa da interrupção

| Tentativa | Resultado |
| --- | --- |
| 1. Inventário e conta | Criou somente o grupo e a conta exclusivos. A verificação de sudo ficou `not_proven` porque o executor exigia retorno 1 para a negativa. A operação parou antes de preparar o release ou instalar a unidade e removeu a conta e o grupo. |
| Controle após a tentativa 1 | Uma consulta somente leitura de `sudo-rs 0.2.13-0ubuntu1` a uma identidade de controle sem privilégio retornou 0 com mensagem explícita de negativa. O executor passou a exigir a negativa textual integral para o usuário esperado, recusando listagens, ausência de prova e outros usuários. Dois testes exercitaram a correção. |
| 2. Mesmo bundle de release | A negativa explícita de sudo do usuário dedicado foi comprovada com retorno 0. O release foi clonado em ext4, o lock conferido e a unidade iniciou. A sonda registrou os controles de identidade, cgroup e mounts, mas retornou `credential_mount=false`. O serviço entrou em `failed` com `Result=exit-code` e `ExecMainStatus=1`. A rodada parou sem repetir o teste de credencial. |

O gerenciador reportou `Slice=system.slice` e `ControlGroup=/system.slice` para a slice. A identidade da unidade e o cgroup da slice fundamentaram o pin `/system.slice/openrouter-canary.service` antes do start. A sonda comparou esse valor com a própria entrada v2 em `/proc/self/cgroup` e confirmou a correspondência. Não houve alteração do pin durante o processo ativo. O gerenciador mostrou `Delegate=no`, `KillMode=control-group`, runtime máximo de 15 s, parada de 3 s, 16 tarefas, 192 MiB e CPU limitada a 50%. A prova de migração e a bateria normal, voluntária, SIGTERM, timeout e filho remanescente não chegaram a iniciar.

## Controles efetivamente observados

| Controle | Resultado na unidade de sistema |
| --- | --- |
| Identidade | A sonda confirmou UID/GID 875/875 e ausência de grupos suplementares indevidos. A política de sudo negou acesso à conta. |
| Privilégios | Confirmados `NoNewPrivs=1` e `CapEff`, `CapPrm`, `CapAmb`, `CapBnd` iguais a zero. |
| Código, dependências de fixture, Git e pin | O clone estava limpo na revisão escolhida e a sonda conferiu revisão, SHA-256 do lockfile e igualdade do lock instalado. A sonda confirmou mount somente leitura e falta de permissão de escrita nas âncoras e nos diretórios pais testados. As tentativas adicionais de abertura para escrita e substituição não rodaram. |
| Home, mounts e interop | A sonda confirmou bloqueio de travessia nos homes e nos caminhos Windows/WSL e interop que ela examina. Nenhum arquivo privado foi aberto. O inventário de possíveis mounts alternativos continua pendente. |
| Relatórios | `LogsDirectory` criou o diretório privado, com propriedade e modo esperados e acesso de escrita segundo o UID do serviço. A escrita efetiva de um relatório adicional não ocorreu após o bloqueio. |
| Rede | As propriedades carregadas mostraram `PrivateNetwork=yes`, `IPAddressDeny=0.0.0.0/0 ::/0` e `RestrictAddressFamilies=AF_UNIX`. A sonda observou somente loopback. O contraste externo do namespace e as tentativas adicionais de sockets IPv4 e IPv6 não foram alcançados. |
| Credencial | A montagem não satisfez o predicado composto da sonda. O journal da invocação observada não continha o marcador da fixture. Propriedade, permissões, canonicalização, número de links, abertura por outro UID, negativa de escrita e ausência em argumentos ou relatórios não foram individualmente comprovados. |

## Credencial no systemd

Foi utilizada somente uma fixture fictícia e foi mantido `ProtectHome=yes`. Na REF-05A.2, um serviço **de usuário** havia retornado `EACCES` em `/run/user`. O serviço **de sistema** atual também falhou no controle de credencial, mas o retorno booleano não identifica se falhou o caminho, o proprietário, o modo, a abertura, a quantidade de links, o tamanho, a proteção do diretório pai ou o mount somente leitura. A inspeção específica do journal após a reversão encontrou a saída do processo e o resultado de falha. Ela não encontrou mensagem de credencial ou errno que permita atribuir a causa. Não se pode concluir que foi a mesma incompatibilidade do ensaio de usuário. [Predicados da sonda](../Backend/evals/diagnostics/ref05a-system/system_probe.py) · [Resultado anterior da REF-05A.2](agent-system-canary-supervised-validation.md#integridade-e-credencial-sintética)

Uma revisão de diagnóstico posterior deverá registrar somente resultados individuais e códigos de erro do caminho efetivo, canonicalização, diretório pai, `lstat`, `fstat`, owner comparado ao UID efetivo, modo, links, abertura e flag somente leitura. A sonda não precisa ler ou registrar o conteúdo para fazer essa distinção. A correção depende do fator medido e de nova rodada autorizada. O loader, `ProtectHome` e `LoadCredential` foram preservados nesta entrega.

## Matriz dos 18 controles

Os estados descrevem esta rodada de sistema. Quando um critério inclui uma prova adicional que ainda falta, a célula conserva `not_tested` e registra a observação parcial.

| Controle | Estado | Evidência e limite |
| --- | --- | --- |
| 1. UID incorreto | `not_tested` | A identidade positiva 875/875 e a ausência de sudo foram comprovadas. O teste negativo na unidade real não rodou. |
| 2. Capability inesperada | `passed` | A unidade real apresentou os quatro conjuntos zerados e `NoNewPrivs=1`. A rejeição de um bit inesperado permanece coberta pela fixture Python. |
| 3. Código gravável | `not_tested` | Mount e negação por permissões foram confirmados nas âncoras e pais. A tentativa negativa de substituição real não rodou. |
| 4. Dependências graváveis | `not_tested` | Mount e lock sintético foram conferidos. Substituição real e a instalação funcional Linux ainda faltam. |
| 5. Home acessível | `passed` | A sonda da unidade negou travessia dos caminhos de home previstos. |
| 6. Mount Windows acessível | `passed` | Travessia dos caminhos Windows/WSL e interop medidos negada. Outros mounts não foram inventariados nesta prova. |
| 7. Interface indevida | `not_tested` | A unidade viu somente loopback. O controle externo e as tentativas adicionais de sockets não rodaram. |
| 8. DNS não autorizado | `not_tested` | A exceção e os testes de DNS estão fora da autorização. |
| 9. HTTPS proibido | `not_tested` | A rodada manteve negação integral e usou somente diagnóstico local. |
| 10. Redirect HTTP | `not_tested` | A unidade não fez HTTP. O teste do cliente em memória continua preservado. |
| 11. Proprietário incorreto da credencial | `not_tested` | A rodada não isolou o proprietário. O resultado `credential_mount=false` registra uma falha do predicado composto de credencial, com causa ainda inconclusiva. |
| 12. Credencial gravável | `not_tested` | O bloqueio composto impediu as tentativas de escrita, rename e substituição. |
| 13. Credencial disponível a outro UID | `not_tested` | O teste de abertura de outro UID não foi alcançado. |
| 14. Marcador removível | `not_tested` | O registro operacional ficou excluído da rodada. |
| 15. Autorização reutilizada | `not_tested` | Nenhuma autorização operacional foi emitida, consumida ou reusada. |
| 16. Filho sobrevive | `not_tested` | A bateria de ciclo de vida foi interrompida antes de iniciar. A reversão isolada terminou sem processos. |
| 17. Migração de cgroup | `not_tested` | Filiação do processo e `Delegate=no` observados. A tentativa de escrever no cgroup de teste não rodou. |
| 18. Manifesto ou revisão divergente | `not_tested` | SHA correto, lockfile e pin conferidos na unidade. Divergências continuam testadas no gate sintético do Backend. |

## Reversão e regressão

A primeira tentativa reverteu apenas conta e grupo. A segunda parou a unidade, confirmou cgroup sem atividade, removeu apenas o arquivo de unidade cujo conteúdo correspondia ao instalado, recarregou o gerenciador e removeu release, relatórios, conta e grupo exclusivos. Ambos os inventários finais indicaram zero processos com o UID da rodada. Uma consulta independente confirmou unidade `not-found/inactive`, sem cgroup residual, e ausência por nome e ID da conta e do grupo. O caminho operacional de autorizações continuou ausente e nenhum registro foi manipulado. O material preservado no repositório contém metadados sanitizados, incluindo as duas falhas, e não contém bytes da fixture.

Passaram **1.199 testes do Backend**, com HEAD fixo na revisão usada no ensaio, **12 testes Python**, typecheck, build e `git diff --check`. A reexecução manteve **338/338** assertions especializadas, **329/329** adversariais, **35/35** históricas e **14/14** prioritárias. A injeção histórica permaneceu com zero chamadas ao modelo e zero pedidos ou execuções de ferramentas.

A decisão operacional continua bloqueada até a comprovação da montagem, dos cenários de ciclo de vida, da exceção HTTPS/DNS e do registro de consumo persistente protegido. Os dois últimos exigem laboratório e autorização separados. Mesmo com essas provas, a execução comercial dependerá de revisão financeira e operacional específica. O gate permanece com `LIVE_EXECUTION_DISABLED` e nenhuma inferência real foi executada.
