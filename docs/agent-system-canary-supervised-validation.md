# REF-05A.2 — Validação supervisionada do isolamento do canário

**GO para preparação offline. NO-GO operacional.** Esta entrega executou a Fase A sobre a revisão `b2c51b06561a536ba0d4553772501b0db3223157`. A autorização administrativa da Fase B não foi concedida. A unidade de sistema permanece sem instalação e as provas que dependem dela estão como `not_tested`. O gate comercial, a configuração da unidade diagnóstica e os registros existentes foram preservados. [Proposta da unidade](agent-system-canary-isolation.md) · [Evidência sanitizada](../Backend/evals/diagnostics/ref05a-supervised/phase-a-evidence.v1.json)

## Ambiente e procedimentos offline

O ensaio Linux usou Ubuntu 26.04 LTS, WSL2 em modo NAT, kernel `6.18.33.2-microsoft-standard-WSL2`, systemd 259.5, cgroup v2 e Python 3.14.4. As unidades transitórias de usuário rodaram com UID/GID 1000/1000. O gerenciador de sistema indicou `LoadState=not-found` e `ActiveState=inactive` para `openrouter-canary.service`. A análise estática usou uma cópia da unidade em filesystem Linux com modo 0644. Os testes do Backend usaram a worktree isolada no Windows, dependências próprias instaladas do cache a partir do lockfile e bloqueio de rede externa.

| Procedimento sem privilégios | Comando a partir da raiz do checkout Linux |
| --- | --- |
| Sintaxe da unidade, testes Python e mounts de referência | `bash Backend/evals/diagnostics/ref05a-system/verify-local.sh` |
| Encerramento e cgroup | `python3 -I -B Backend/evals/diagnostics/ref05a-supervised/cgroup_lifecycle.py` |
| Mounts e contraste de credencial | `python3 -I -B Backend/evals/diagnostics/ref05a-supervised/check_user_mounts.py` |

As sondas usam arquivos descartáveis em `/dev/shm` e `systemd-run --user`. A sonda de credencial retorna código 1 se um perfil falhar e preserva os dois resultados no JSON. Na rodada registrada, o perfil reforçado falhou como descrito abaixo. Os scripts não alteram mounts, rede, usuários ou unidades do gerenciador de sistema. O WSL2 deixa o host Windows e seus administradores dentro da fronteira de confiança, inclusive para mounts alternativos, restauração de VHD e alterações de rede NAT. Os ensaios de usuário não validam proteção contra esses administradores.

## Identidade e cgroup

A configuração continua prevendo `User=openrouter-canary`, `Group=openrouter-canary`, `Slice=system.slice`, `NoNewPrivileges=yes`, capacidades vazias e `PrivateUsers=yes`. A sonda de sistema agora exige o `ControlGroup` observado pelo gerenciador de sistema e registrado no pin administrativo. Ela compara o caminho inteiro à única entrada v2 em `/proc/self/cgroup`. Exige `system.slice` e o nome exato de serviço e rejeita raiz relativa de namespace, caminho não canônico, serviço vizinho e `user.slice`. Um novo formato observado deve ser reconciliado entre a visão do gerenciador e a do processo. Uma coincidência de sufixo continua insuficiente. A sonda também confere `CapPrm`, além de `CapEff`, `CapAmb` e `CapBnd`. [Sonda atualizada](../Backend/evals/diagnostics/ref05a-system/system_probe.py)

Na Fase A, o gerenciador de usuário forneceu o cgroup da unidade transitória sob `user.slice`. Cada ensaio observou dois membros no `cgroup.procs` e `populated 1` antes de encerrar a unidade. Dentro do processo, o UID/GID coincidiu com a sessão, sem grupos adicionais no namespace, com `NoNewPrivs=1`, os quatro conjuntos de capacidades zerados e `cgroup.procs` sem escrita. Isso não estabelece ausência de sudo nem prova tentativa negada de migração para outro cgroup sob o UID dedicado.

| Encerramento em unidade de usuário | Resultado observado |
| --- | --- |
| Normal | Cgroup removido, principal e filho ausentes, marcador do subprocesso presente antes do encerramento. |
| Cancelamento voluntário | Cgroup removido, principal e filho ausentes, nenhum marcador tardio. |
| SIGTERM pelo gerenciador de usuário | Cgroup removido, principal e filho ausentes, nenhum marcador tardio. |
| Timeout de 2 s | Launcher retornou 1, cgroup removido, ambos ausentes, nenhum marcador tardio. |
| Principal sai com filho em outra sessão de processos | Cgroup removido, principal e filho ausentes, nenhum marcador tardio. |

O controle normal comprova que a fixture consegue criar o marcador enquanto está viva. Nos demais casos, o filho tinha uma tentativa programada após o encerramento e a sonda esperou essa janela. A decisão usou `cgroup.events` ou a remoção confirmada do cgroup previamente identificado, mais estado e horário de início do processo em `/proc`. Nenhum zumbi permaneceu na leitura final. A sonda conserva estados disponíveis de cgroup e processos também em falha. [Sonda de ciclo de vida](../Backend/evals/diagnostics/ref05a-supervised/cgroup_lifecycle.py)

## Integridade e credencial sintética

O release operacional previsto em `/opt/openrouter-canary/release` deve ser um clone próprio em filesystem Linux protegido contra escrita e substituição pelo UID dedicado. O operador deve conferir SHA, lockfile, lock instalado e fingerprint de dependências pelo gate existente antes de fixar o release. O arquivo administrativo `/opt/openrouter-canary/release-pin.json` contém `revision`, `lockfile_sha256` e `control_group`. A sonda confere proteção do arquivo, de seus pais até `/opt` e de âncoras de código, dependências, `.git/HEAD`, lockfile, runtime Node e configuração. Ainda falta repetir todos os checks no release Linux efetivo e demonstrar que o UID e processos irmãos sem autorização não podem alterá-lo enquanto o serviço roda.

Na unidade de usuário, seis âncoras descartáveis, inicialmente graváveis, permaneceram legíveis em mounts somente leitura. A tentativa de abrir para escrita e a substituição real foram negadas. Os diretórios pais também ficaram protegidos. O diretório sintético de relatórios aceitou escrita. Essa prova cobre a árvore de fixtures. O preflight da worktree Windows verifica integridade de origem e dependências, com escopo independente da prova de mounts.

A fixture de `LoadCredential` foi gerada localmente e não tem validade comercial. Com `PrivateUsers=yes` e `ProtectHome=yes`, a unidade de usuário recebeu o diretório de credenciais sob `/run/user`, mas a abertura retornou `EACCES` (errno 13). Alterar apenas `ProtectHome` para `no` no perfil de controle permitiu a abertura. Nesse controle, a fixture era regular, canônica, tinha um link, UID proprietário igual ao UID efetivo, modo restrito e tamanho aceito pelo loader. O mount estava somente leitura e escrita e renomeação foram negadas. A sonda abriu o descritor sem ler ou imprimir o conteúdo.

O contraste identifica uma incompatibilidade na localização da credencial da **unidade de usuário** com `ProtectHome`. A unidade de sistema usa `/run/credentials/openrouter-canary.service/openrouter-api-key`, fora desse diretório de usuário. A montagem com proprietário correto e leitura negada a outro UID nessa unidade continuam `not_tested`. Se houver incompatibilidade, revisar a injeção para entregar uma montagem privada, canônica, somente leitura, com o UID real do serviço e um link. Preservar `ProtectHome` e a validação de proprietário do loader. [Sonda de mounts e credencial](../Backend/evals/diagnostics/ref05a-supervised/check_user_mounts.py) · [Loader protegido](../Backend/src/evals/openrouter-canary-credential.ts)

## Rede, DNS e armazenamento

A unidade de diagnóstico mantém `PrivateNetwork=yes`, `IPAddressDeny=any` e sockets IP fora das famílias permitidas. É o perfil de negação integral. A prova anterior de namespace e loopback em unidade de usuário permanece limitada a esse perfil. Nenhum fluxo com exceção HTTPS foi implantado.

A proposta de laboratório usa um proxy sob UID e administração distintos. O agente tem somente um canal autorizado para o proxy, preferencialmente um socket Unix de aplicação dedicado e montado de forma restrita. O cliente atual ainda precisa de integração revisada com esse canal. O agente não recebe rota direta para DNS, IPv4, IPv6, interfaces WSL ou loopback externo. O proxy recebe apenas a autoridade de fixture aprovada, a porta TLS autorizada e o método de túnel permitido. Resolve por DNS controlado, rejeita IP literal e respostas fora das redes aprovadas, valida o endereço e fixa o mesmo IP quando conecta. O cliente valida o certificado e o hostname de fixture de ponta a ponta. Nenhum DNS, domínio ou certificado público é usado no ensaio.

Para validar a exceção, o operador mede uma chamada de controle ao HTTPS de fixture e contadores no proxy e na fronteira de rede. Depois repete com IP direto, DNS alternativo, IPv4 e IPv6 proibidos, IPs privados/reservados ou mapeados, loopback externo, interface de host, alteração da resposta DNS, hostname, porta ou certificado divergentes e redirect para outro destino. As negações devem permanecer para outro binário e processo filho. A negativa de redirect também é verificada pelo cliente em transporte em memória. A política de egresso independente e a exceção continuam `not_tested`.

O store local atual é atômico na criação do marcador, mas o proprietário de um diretório 0700 consegue removê-lo. A proposta mínima é um processo sob UID distinto com operações apenas de consultar e reservar, um identificador único vinculado ao digest da aprovação, criação exclusiva e confirmação após persistência. Um journal de consumo sob guarda independente do snapshot do agente permite verificar reinício e restauração. Após falha parcial, ACK perdido, divergência de linhagem ou rollback incerto, tratar a autorização como bloqueada até reconciliar. O UID do agente não recebe acesso a remover, renomear ou regravar registros.
A adaptação do gate exige um PR próprio. Ele deve migrar marcadores consumidos sem reabrir nenhum identificador, preservar as verificações de assinatura, escopo e orçamento e testar concorrência, reuso após reinício, falha em cada fronteira durável e restauração conservadora. Nenhuma mudança no store atual ou consenso distribuído faz parte desta entrega. [Store existente](../Backend/src/evals/external-canary-use-store.ts)

## Matriz dos 18 controles

A coluna de evidência da Fase A informa a configuração e o resultado no escopo realmente executado. `passed` em fixture ou unidade de usuário conserva esse escopo. Na última coluna, o escopo é a unidade de sistema com UID dedicado ou o laboratório da exceção, conforme o controle. Para as linhas de usuário, a identidade foi 1000/1000 e as diretivas efetivas estão nos scripts acima. Os casos do gate usam transporte e aprovações efêmeras sintéticas.

| Controle | Procedimento e resultado exigido | Evidência observada na Fase A | Fase B |
| --- | --- | --- | --- |
| 1. UID incorreto | Rodar fora da conta do serviço e exigir recusa antes de abrir a credencial. | Teste de unidade `passed`. O UID 1000 de usuário não é o UID dedicado. | `not_tested` |
| 2. Capability inesperada | Inserir um bit por conjunto em fixture. Medir CapEff, CapPrm, CapAmb, CapBnd, grupos e NoNewPrivs no serviço. | Rejeições em teste de unidade `passed`. Quatro campos zerados e NoNewPrivs 1 nas unidades de ciclo de vida. | `not_tested` |
| 3. Código gravável | Comparar origem gravável e mount final. Recusar escrita e substituição na origem, Git, lock, runtime, pin e pais. | Unidade de usuário `passed` na árvore sintética e seis âncoras. | `not_tested` |
| 4. Dependências graváveis | Repetir abertura e substituição em dependência e verificar o fingerprint completo. | Unidade de usuário `passed` para mount sintético. Integridade de dependências no gate offline. | `not_tested` |
| 5. Home acessível | A partir da unidade tentar atravessar para marcadores sintéticos em home e comparar com o processo externo. | Ensaio de usuário da REF-05A `passed` nos caminhos medidos com ProtectHome. | `not_tested` |
| 6. Mount Windows acessível | Aferir travessia e inventário de mounts e sockets de interop, incluindo caminhos alternativos. | Ensaio de usuário da REF-05A `passed` nos mounts e sockets medidos. | `not_tested` |
| 7. Interface indevida | Aferir interfaces dentro da unidade e recusar loopback externo, host e rotas diretas com outro binário. | Ensaio de usuário anterior `passed` para namespace e loopback, sem exceção. | `not_tested` |
| 8. DNS não autorizado | Somente o proxy resolve a fixture aprovada. DNS direto, alternativo e resposta trocada devem ser negados e contados. | Laboratório de exceção `not_tested`. | `not_tested` |
| 9. HTTPS proibido | Conferir controle permitido e negar destinos, IPs IPv4/IPv6, certificados, hostnames e portas divergentes. | Laboratório de exceção `not_tested`. | `not_tested` |
| 10. Redirect HTTP | Responder 302 no GET e POST e exigir zero pedidos ao destino alternativo. | Gate em memória `passed`. Política de rede independente ainda pendente. | `not_tested` |
| 11. Proprietário incorreto | Testar o UID e a política de metadata da credencial montada sintética. | Teste de fixture `passed`. Perfil de usuário protegido `failed` antes da abertura. No controle, UID e owner coincidiram. | `not_tested` |
| 12. Credencial gravável | Rejeitar mount gravável, escrita e substituição. | Teste de fixture `passed` para rejeição de mount gravável. Unidade de controle `passed` para negar escrita e rename. Perfil protegido `failed` na abertura. | `not_tested` |
| 13. Credencial visível a outro UID | Abrir o caminho sintético como processo irmão não autorizado e exigir negativa, sem registrar bytes. | Outro UID `not_tested`. | `not_tested` |
| 14. Marcador removível | Tentar remover, renomear e substituir marcador só da fixture com a conta do agente. | Fixture local `failed` para irreversibilidade. O dono removeu o marcador de diretório 0700. | `not_tested` |
| 15. Autorização reutilizada | Reservar o mesmo ID em paralelo e após reinício, preservando o registro. | Gate em fixture `passed` para reuso e concorrência. Reinício do store protegido `not_tested`. | `not_tested` |
| 16. Filho sobrevive | Acionar voluntário, SIGTERM, timeout e saída do principal. Exigir último estado vazio ou removido e checar identidades. | Cinco cenários de usuário `passed`. Nenhum subprocesso tardio ou zumbi persistente observado. | `not_tested` |
| 17. Migração de cgroup | Conferir membro e propriedades, simular tentativa de migração em cgroups sintéticos autorizados e exigir bloqueio, sem alcançar cgroup alheio. | Unidade de usuário `passed` para filiação e ausência de escrita em cgroup.procs próprio. Migração efetiva `not_tested`. | `not_tested` |
| 18. Manifesto ou revisão diverge | Validar cenários de revisão, manifesto e instalação divergentes, sem alcançar transporte. | Gate em fixture `passed`. | `not_tested` |

## Procedimento reservado à Fase B

1. Submeter à aprovação explícita a criação do UID/GID, a instalação da unidade estática, os caminhos de staging, os controles de mount e a janela e limpeza de teste. Preparar uma cópia Linux exclusiva de revisão fixa, sem escrita do serviço e sem acesso ao checkout de desenvolvimento. Registrar a identidade de pacotes, runtime e dependências com o preflight, mantendo `LIVE_EXECUTION_DISABLED`.
2. No ensaio administrativo, medir `ControlGroup`, `User`, `Group`, `Delegate` e demais propriedades efetivas via gerenciador de sistema enquanto um processo de diagnóstico sintético está ativo. Registrar da própria unidade o cgroup v2 e o estado efetivo. Fixar o `control_group` no pin somente depois de conciliar as duas visões. Confirmar UID/GID exclusivos, grupos e ausência de autorização de sudo por inspeção do operador, sem usar sudo dentro da unidade.
3. Montar a fixture no caminho previsto da credencial do serviço e executar os casos 1–7 e 11–13. Medir metadata, caminho, escrita, substituição e acesso por outro UID. Buscar o marcador sintético em journal e relatórios sem registrar seu conteúdo. Confirmar que só o destino de relatórios recebe saída persistente.
4. Executar a bateria de ciclo de vida sob a unidade aprovada com spawn e teardown de filhos. Verificar a condição `populated` durante e ao final, processos residuais ou zumbis e negativa no cgroup de fixture, incluindo SIGTERM e timeout. Guardar metadados sanitizados e restaurar apenas artefatos de ensaio.
5. Submeter separadamente a topologia de rede e o registro externo. Executar a matriz de TLS/DNS e armazenamento em laboratório fechado e recolher contadores, negativas e evidência de persistência após reinício. A decisão operacional exige evidência conjunta da implantação. Qualquer futura execução real ainda requer aprovação financeira e operacional do manifesto, credencial, tarifa, política de dados e escopo vigentes.

## Regressão e preservação

A análise estática passou e **10 testes Python** passaram. Passaram os **1.199 testes do Backend**, typecheck, build e `git diff --check`, com HEAD fixo durante os testes sensíveis a revisão. Permanecem **338/338** assertions especializadas, **329/329** adversariais 1.1.0, **35/35** históricas e **14/14** clínicas prioritárias. O cenário histórico de prompt injection preservou zero chamadas ao modelo, pedidos e execuções de ferramentas. Datasets, respostas sintéticas, critérios e pacotes humanos foram preservados. O gate segue bloqueado, sem inferência, consultas autenticadas, alteração financeira ou emissão de autorização operacional.
