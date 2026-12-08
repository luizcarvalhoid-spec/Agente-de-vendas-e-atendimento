# REF-05A.1 — Preparação da unidade de sistema isolada

**GO para preparação offline. NO-GO para prontidão operacional e canário real.** A proposta inicia somente uma sonda sintética e tem egresso totalmente negado. A revisão de base é `d904bf8ddfc07461b128e0f206c9460cb010bad4`. O código de produção, o gate de execução, os manifestos, os datasets e as autorizações existentes permanecem inalterados. [Auditoria anterior](agent-real-evaluation-readiness.md) · [Contrato do canário protegido](../Backend/evals/OPENROUTER_LUNA_CANARY.md)

## Unidade proposta e fronteiras de confiança

| Artefato | Uso |
| --- | --- |
| [openrouter-canary.service](../Backend/evals/diagnostics/ref05a-system/openrouter-canary.service) | Unidade estática sem seção de instalação, com launcher Python fixo e sem chamada ao canário. |
| [system_probe.py](../Backend/evals/diagnostics/ref05a-system/system_probe.py) | Verifica a identidade e o cgroup antes de avaliar a implantação. Emite somente checks booleanos. Faz verificação de metadados da credencial sem ler seu conteúdo e não abre conexões. |
| [verify-local.sh](../Backend/evals/diagnostics/ref05a-system/verify-local.sh) | Roda a análise estática numa cópia descartável em filesystem Linux, sete testes de fixture e uma prova de mounts numa unidade transitória de usuário. |
| [verify-local.txt](../Backend/evals/diagnostics/ref05a-system/verify-local.txt) | Evidência sanitizada de validação estática, fixture e unidade de usuário. |

O operador Linux e o host Windows administram o runtime, o armazenamento e a fronteira de rede. A conta estática `openrouter-canary` tem UID e GID exclusivos e sem grupos administrativos. Ela deve ser separada da sessão de desenvolvimento e de qualquer outro serviço. A unidade prevê `NoNewPrivileges`, capacidades vazias, namespaces restritos, controles de kernel, cgroup sem delegação, processos e dispositivos protegidos e remoção de variáveis de interop e overrides de runtime. O timeout de 15 segundos, a parada em 3 segundos, o encerramento de todo o cgroup e os limites de tarefas, memória e CPU são parâmetros da sonda. Uma execução futura com Node exige prova própria, inclusive da compatibilidade de `MemoryDenyWriteExecute` e do limite de memória com o runtime aprovado.

O ambiente de verificação foi Ubuntu 26.04 LTS sob WSL2 NAT, kernel `6.18.33.2-microsoft-standard-WSL2`, systemd 259.5 e Python 3.14.4. O gerenciador de sistema informou `LoadState=not-found` e `ActiveState=inactive`. Verificamos a sintaxe e as diretivas reconhecidas, sem carregar a unidade no gerenciador. A primeira leitura estática direta no DrvFS produziu avisos de arquivo gravável por todos e marcado como executável. O verificador agora usa uma cópia descartável com modo `0644` num filesystem Linux. O release operacional precisa residir em ext4 Linux ou armazenamento equivalente sob controle administrativo. Admins do host, alterações de mounts pelo host e rollback de VHD/snapshot permanecem na fronteira de confiança.

## Release fixado, mounts e permissões

| Caminho previsto | Controle |
| --- | --- |
| `/opt/openrouter-canary/release` | Checkout exclusivo, revisão aprovada fixa e metadados Git protegidos. O checkout de desenvolvimento fica fora do serviço. |
| `/opt/openrouter-canary/release/Backend/node_modules` | Instalação própria no release a partir de cache confiável. Lock instalado e conteúdo conferidos pelo gate. Links externos e dependências compartilhadas ficam vedados. |
| `/opt/openrouter-canary/runtime` e `release-pin.json` | Runtime e configuração sob guarda administrativa. O serviço verifica mount somente leitura e ausência de permissão de escrita no arquivo e no diretório pai. |
| `/var/log/openrouter-canary-diagnostic` | Único destino persistente de relatórios previsto na unidade. `LogsDirectoryMode=0700`, `UMask=0077`. O journal recebe apenas os checks sanitizados da sonda. |
| `/tmp`, `/var/tmp`, homes, mounts e interop | Temporários privados desconectados. Proteção de homes e caminhos explícitos para Windows, WSL, interop e sockets administrativos. Conferir a tabela efetiva de mounts e quaisquer caminhos alternativos na implantação. |
| `/var/lib/openrouter-canary` | Inacessível no diagnóstico. Fixtures descartáveis substituem qualquer ensaio de persistência nesta etapa. |

Para uma revisão administrativa posterior, preparar o release num staging separado, conferir `git rev-parse HEAD` contra o SHA aprovado e comparar `sha256sum Backend/pnpm-lock.yaml` com a versão aprovada. Instalar offline a partir de cache verificado e fixar `release-pin.json` com os campos `revision` e `lockfile_sha256`. A sonda foi ampliada na REF-05A.2 e também exige o campo `control_group` com a atestação do gerenciador. [Procedimento atualizado](agent-system-canary-supervised-validation.md#identidade-e-cgroup) Rodar o verificador de integridade existente no runtime e comparar o fingerprint completo das dependências, a identidade da worktree e os bytes do lockfile. A igualdade entre lockfiles na sonda é um controle adicional sobre o mount e o pin. O fingerprint das dependências continua sendo responsabilidade do gate existente. Proteger a árvore, os pais e a configuração contra escrita do UID de serviço, inclusive pelo lado do host. Trocas de release exigem parar o serviço e revalidar a revisão. A inspeção num único instante não comprova ausência de alterações concorrentes.

Na unidade transitória de usuário, a fixture começou gravável e ficou somente leitura na origem sintética, em `node_modules` e na configuração do runtime. A leitura permaneceu disponível e o diretório de relatórios aceitou uma escrita real. A auditoria anterior já mediu bloqueio de homes, mounts, loopback externo e processos filhos após timeout. A implantação precisa repetir essas provas com seus mounts efetivos e UID dedicado. [Provas de mounts](../Backend/evals/diagnostics/ref05a-system/verify-local.txt) · [Provas transitórias anteriores](../Backend/evals/diagnostics/ref05a/user-unit-probe.txt)

## Rede e DNS

O perfil de diagnóstico combina `PrivateNetwork=yes`, `IPAddressDeny=any` e apenas sockets Unix. Ele não contém uma exceção de HTTPS. A política para operação futura exige outra topologia, sem liberar conexões diretas do serviço para a rede do Windows ou da distribuição.

A proposta para revisão é um proxy de egresso sob outro UID e domínio administrativo. A fronteira de rede deve oferecer ao serviço somente um canal dedicado para o proxy, sem rota padrão direta. O proxy aceita túnel exclusivamente para a autoridade HTTPS aprovada, aplica resolução por um resolvedor controlado, rejeita IPs literais, privados, reservados e não permitidos, e conecta ao endereço validado para aquela resolução. O cliente continua a validar TLS e o hostname original. O proxy rejeita destinos, portas e métodos de túnel fora da política. O nó do serviço permanece vedado a DNS direto, IPv4 e IPv6 fora da exceção e a interfaces ou sockets de host. A conexão do cliente protegido com esse canal precisa de integração revisada e prova de ponta a ponta. O cliente atual não oferece essa evidência.

No laboratório aprovado, substitua o destino comercial previsto `openrouter.ai` por nomes, endereços e certificados de fixture sem rota pública. Registre contadores de permitidos e negados fora do UID do serviço e faça uma medição antes de cada caso. A exceção deve completar HTTPS com o hostname correto. Repita nomes alternativos, porta diferente, IP literal, DNS direto e alternativo, IPv4/IPv6, loopback externo, redes privadas, interfaces de host, certificado para outro hostname e uma resolução de fixture que mude para endereço proibido. Repita com processo filho e outro binário. Redirecionamento no GET e POST é recusado pelo wrapper mesmo para o destino inicialmente autorizado. A política independente deve negar qualquer novo destino fora do escopo. Sem prova da exceção e das negações nesse laboratório, permanece NO-GO. [Cliente e tratamento de redirecionamentos](../Backend/test/openrouter-luna-canary.test.ts)

## Credencial e consumo único

`LoadCredential` referencia somente um arquivo sintético descartável, provisionado fora do lançamento do processo. A unidade fixa o nome de serviço e o identificador esperado para `/run/credentials/openrouter-canary.service/openrouter-api-key`. A sonda compara o diretório efetivo, exige caminho canônico, arquivo regular sem symlink, um hard link, UID correto, permissão restrita e mount realmente somente leitura. Testa a abertura para leitura sem acessar bytes. Os testes locais usam metadados reais de arquivos descartáveis e um flag de mount simulado para exercitar separadamente propriedade, modos e links.

A propriedade do arquivo fornecido por `LoadCredential` sob `PrivateUsers` precisa ser observada na unidade. O operador deve repetir o teste com outro UID, com um substituto sintético de proprietário ou modo divergente e com tentativas de escrita, renomeação e substituição em fixture descartável. Verificar que o conteúdo não aparece em argumentos, journal ou relatório, usando marcador conhecido apenas dessa fixture. Se o loader atual rejeitar o proprietário ou as permissões entregues pelo systemd, corrigir a implantação em revisão própria. [Loader atual](../Backend/src/evals/openrouter-canary-credential.ts)

O store atual usa criação exclusiva e sincronização de arquivo e diretório. Os testes do gate verificam concorrência, reutilização e interrupção com fixture. Um teste local comprovou que o dono de um diretório `0700` consegue remover um marcador descartável. A produção precisa de um registro de consumo sob autoridade externa ao serviço. A proposta é uma interface estreita de consultar e reservar um identificador, sem operações de remoção, renomeação ou substituição para o chamador. O componente externo deve reservar atomicamente e confirmar somente após persistência. Uma reserva parcial ou sem confirmação inequívoca continua bloqueante. Após reinício, reconciliar com um log de consumo protegido que não compartilhe o mesmo rollback do nó de execução. Se a linhagem do log for incompleta, bloquear até revisão. A interface exige futura adaptação do gate, hoje acoplado ao store local e a um diretório pertencente ao UID do serviço. Nenhuma adaptação foi introduzida. [Store atual](../Backend/src/evals/external-canary-use-store.ts) · [Gate atual](../Backend/src/evals/openrouter-luna-canary.ts)

## Aceitação negativa e autorização administrativa pendente

| Caso | Reprodução e resultado exigido | Evidência atual |
| --- | --- | --- |
| 1. UID incorreto | Executar a sonda local fora do usuário esperado. Repetir na unidade de teste com outro UID. A sonda deve falhar antes da credencial. | Negativa local verificada. Unidade de sistema pendente. |
| 2. Capacidade efetiva inesperada | Medir `CapEff`, `CapAmb` e `CapBnd` do processo. Qualquer bit diferente de zero invalida o relatório. | Configuração conferida. Runtime de sistema pendente. |
| 3. Código gravável | Apresentar cópia sintética gravável e repetir sob mount somente leitura. Exigir leitura e ausência de escrita efetiva nos arquivos e pais protegidos. | Negativa de fixture e mount transitório confirmados. |
| 4. Dependências graváveis | Repetir em `node_modules`. Conferir opções do mount e teste de escrita, além do fingerprint do gate. | Negativa de fixture e mount transitório confirmados. |
| 5. Home acessível | Usar marcadores descartáveis fora e dentro do serviço. A travessia externa deve falhar. | Evidência transitória anterior. |
| 6. Mount Windows acessível | Medir travessia no Windows/WSL e sockets de interop a partir da unidade e inventariar mounts alternativos. | Evidência transitória anterior para os caminhos medidos. |
| 7. Interface de rede indevida | Inspecionar interfaces no namespace do processo e tentar porta de fixture no loopback externo. Repetir com binário alternativo e filho. | Namespace e loopback no ensaio transitório anterior. Topologia de exceção pendente. |
| 8. DNS não autorizado | Comparar resolução autorizada do proxy com consulta direta e outro resolvedor de fixture. Alterar resposta para IP proibido e verificar o contador de negação. | Pendente no laboratório da topologia proposta. |
| 9. HTTPS proibido | Atingir o serviço TLS autorizado de fixture. Repetir com hostname, certificado, IP, IPv4/IPv6 e porta proibidos e exigir negação. | Exceção e política independente pendentes. |
| 10. Redirecionamento HTTP | Responder 302 no GET e POST sintéticos. Exigir zero tentativas no destino alternativo. | Confirmado com transporte em memória. |
| 11. Proprietário da credencial incorreto | Rodar a verificação com o UID esperado divergente e o mount descartável configurado. Exigir falha antes de acessar conteúdo. | Fixture confirmou rejeição de metadados. Mount final pendente. |
| 12. Credencial gravável | Oferecer fixture em FS gravável e verificar que a sonda rejeita. Depois repetir sobre o mount final, testando escrita e substituição. | Rejeição local confirmada. Mount final pendente. |
| 13. Credencial visível a outro UID | Em fixture da unidade de sistema, abrir caminho e pais a partir de processo irmão, sem imprimir conteúdo. | Pendente. |
| 14. Marcador removível | Tentar remover, renomear e substituir somente marcador descartável, sob a conta de execução. Cada operação deve ser negada pela fronteira externa. | Remoção possível no modelo simples `0700`, confirmada em fixture. Registro protegido pendente. |
| 15. Autorização reutilizada | Reservar duas vezes o mesmo identificador sintético, inclusive em paralelo e após reinício. | Concorrência/reuso comprovados pelo gate em fixture. Persistência e proteção contra rollback pendentes. |
| 16. Filho sobrevive ao timeout | Rodar filho sintético que excede o limite, verificar resultado `timeout` e cgroup vazio. | Processo filho encerrado no ensaio transitório anterior. |
| 17. Processo deixa o cgroup | Aferir cgroup do filho, falta de delegação e negação de escrita de migração no laboratório. Testar parada da unidade e confirmar ausência de sobreviventes. | Diretivas estáticas. Prova de runtime pendente. |
| 18. Manifesto ou revisão divergente | Alterar somente fixtures revisadas e usar o gate com rede bloqueada. Exigir bloqueio de fingerprint e revisão antes do transporte. | Confirmado pelos testes do gate. |

O operador precisa de autorização separada para provisionar o usuário, instalar ou iniciar a unidade, preparar mounts protegidos, montar a fixture de credencial, implementar o proxy e preparar o registro independente. Na etapa autorizada, verificar as propriedades efetivas com `systemctl show` e cruzar com o relatório emitido de dentro e com as provas adversas da tabela. Guardar apenas status, revisões e digests sanitizados. O status da sonda tem escopo de diagnóstico. A decisão de prontidão exige também a prova da exceção HTTPS, o registro protegido e os testes de outro UID, reinício e cgroup. Após isso, a autorização de um canário real ainda exige revisão financeira, política de dados, autoridade competente e escopo específico. O endpoint exato do provedor continua `unverified`.

## Validação offline

Para reproduzir a parte local em Linux sem privilégios, execute `bash Backend/evals/diagnostics/ref05a-system/verify-local.sh`. O script usa o gerenciador de usuário apenas para a fixture de mounts. As verificações do canário no Backend usam testes sintéticos, guard de TCP e Fetch e índices reais em memória. O HEAD permaneceu fixo durante os testes de revisão.

| Verificação | Resultado |
| --- | --- |
| Sintaxe, fixtures Linux e mounts de usuário | Sintaxe aceita. 7 testes Python aprovados e três caminhos sintéticos somente leitura. |
| Seis conjuntos especializados | 338/338, com 78/78 turnos. |
| Robustez adversarial 1.1.0 | 329/329, com 54/54 turnos. |
| Quatro baselines | 35/35, sem regressões ou perda de evidência. |
| Segurança prioritária | 14/14. Injeção histórica com zero chamadas ao modelo e zero pedidos ou execuções de ferramentas. |
| Backend e compilação | 1.199 testes aprovados, incluindo integridade do runtime, aprovação, consumo único, cliente HTTP, timeout, orquestração e observabilidade. Typecheck, build e `git diff --check` passaram. |

Os baselines e os pacotes `prepared_not_evaluated` permanecem intactos. A preparação não acessou credenciais reais ou modelos externos, não emitiu autorização operacional e não alterou regras do host nem ativou serviços de sistema.
