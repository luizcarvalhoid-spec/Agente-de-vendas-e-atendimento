# REF-05A.4 — Diagnóstico individualizado da montagem de credenciais

**GO para merge da instrumentação offline. NO-GO para nova execução operacional sem autorização separada.** A REF-05A.3 registrou `credential_mount=false` na unidade de sistema e reverteu a operação. O predicado anterior combinava verificações com curto-circuito. Um resultado falso ou um erro de filesystem chegava ao journal como um único booleano, sem identificar a propriedade medida. A causa histórica continua inconclusiva. [Evidência histórica preservada](../Backend/evals/diagnostics/ref05a-phase-b/phase-b-evidence.v1.json) · [Relatório da Fase B](agent-system-canary-phase-b-execution.md)

## Contrato da sonda e evidência

O relatório continua em `scope=system_diagnostic_only`. A sonda publica `credential_diagnostics` como um objeto indexado por identificador estável. Cada verificação tem `status` igual a `passed`, `failed` ou `not_evaluated`. Resultados bloqueados usam `blocked_by` com o identificador da primeira dependência relevante. O executor mantém o bloco junto aos campos anteriores da linha sanitizada do journal. Relatórios legados continuam aceitos sem o novo campo. [Sonda](../Backend/evals/diagnostics/ref05a-system/system_probe.py) · [Coleta do journal](../Backend/evals/diagnostics/ref05a-phase-b/run_phase_b.py)

| Identificador | Propriedade |
| --- | --- |
| `directory_env_present` | Presença de `CREDENTIALS_DIRECTORY`. |
| `directory_env_matches` | Correspondência literal com o diretório esperado. |
| `directory_exists` | Existência de um diretório no caminho esperado. |
| `canonical_path` | Caminho completo canônico, incluindo os pais. |
| `directory_traversable` | Permissão de travessia do diretório. |
| `directory_not_writable` | Negativa de escrita para o processo. |
| `file_exists` | Entrada da credencial encontrada por `lstat`. |
| `file_not_symbolic` | A entrada da credencial não é um link simbólico. |
| `descriptor_open` | Abertura com `O_RDONLY \| O_NOFOLLOW \| O_NONBLOCK`. |
| `descriptor_metadata` | Metadados obtidos no descritor por `fstat`. |
| `file_regular` | Arquivo regular. |
| `file_one_link` | Um único hard link. |
| `file_owner_matches` | Proprietário igual ao UID efetivo. |
| `file_restricted_mode` | Leitura permitida ao proprietário, sem acesso para grupo e outros. |
| `file_size_in_range` | Entre 26 e 256 bytes, inclusive. |
| `mount_read_only` | Flag somente leitura consultada no descritor. |
| `descriptor_closed` | Retorno bem-sucedido de fechamento do descritor. |

Uma chamada ao filesystem que informa erro usa apenas o nome simbólico do errno, como `ENOENT`, `EACCES`, `ELOOP` ou `EIO`. Falhas sem código reconhecido usam `FILESYSTEM_ERROR`. A consulta de acesso preserva o errno. Apenas `EACCES`, `EPERM` ou `EROFS` servem como evidência de negativa de escrita. Erros inesperados como `EIO` deixam essa verificação reprovada. O resultado publica estados e códigos. Ele omite caminhos observados, valor de ambiente, nomes de usuário, mensagens de exceção, tamanho exato, bytes e hash da credencial.

A sonda não consulta caminhos de credencial enquanto UID e cgroup não forem confirmados ou enquanto o diretório informado não corresponder literalmente ao esperado. Para o caminho autorizado, os metadados de `lstat` permanecem úteis quando a canonicalização, a proteção do diretório ou a abertura falham. Uma entrada simbólica bloqueia a coleta sobre seu alvo. A abertura exige entrada regular, caminho canônico e diretório não gravável. Se abrir, a sonda usa `fstat` como fonte principal e mede o mount separadamente. Se `fstat` falhar, a sonda preserva os metadados da entrada, registra a falha de `descriptor_metadata` e ainda tenta medir o mount. O descritor não é lido e o fechamento é sempre tentado no `finally`. Erro de fechamento é registrado sem nova tentativa de fechar o mesmo número de descritor.

Exemplo parcial de uma abertura negada, com a propriedade de proprietário observada por `lstat`.

```json
{
  "descriptor_open": { "status": "failed", "error_code": "EACCES" },
  "file_owner_matches": { "status": "passed" },
  "mount_read_only": { "status": "not_evaluated", "blocked_by": "descriptor_open" },
  "descriptor_closed": { "status": "not_evaluated", "blocked_by": "descriptor_open" }
}
```

O agregado `checks.credential_mount` continua sendo booleano na unidade com identidade e cgroup confirmados. Ele só passa quando todas as verificações obrigatórias passam, inclusive metadados no descritor e fechamento. Qualquer `failed` ou `not_evaluated` impede o ciclo de vida. Fora da identidade e do cgroup esperados, o relatório conserva o bloqueio anterior e informa as verificações individuais como `not_evaluated`. O arquivo da unidade, seu isolamento, os comandos e o rollback do executor, o loader de produção e `LIVE_EXECUTION_DISABLED` foram preservados. [Unidade de diagnóstico](../Backend/evals/diagnostics/ref05a-system/openrouter-canary.service) · [Loader protegido](../Backend/src/evals/openrouter-canary-credential.ts)

## Validação offline

Execute no Linux como usuário comum, a partir da raiz da worktree.

```sh
bash Backend/evals/diagnostics/ref05a-system/verify-local.sh
python3 -B Backend/evals/diagnostics/ref05a-phase-b/test_phase_b.py
```

Os testes Python cobrem ausência ou divergência de configuração, diretório e arquivo inexistentes, symlink na entrada ou pai, arquivo não regular, proprietário incorreto, permissões de grupo, hard link adicional, limites de tamanho, `EACCES` e `ENOENT` na abertura, falhas de canonicalização, mounts e diretórios graváveis, perda de travessia, erro de acesso, falhas de metadados, evidência parcial e fechamento com erro. Também verificam sucesso sem leitura de conteúdo, bloqueio de ciclo de vida com as demais verificações positivas e compatibilidade do executor com o journal antigo e o estruturado. As falhas de syscall foram simuladas nos testes em que o erro exato não pode ser provocado de modo portátil por um usuário comum. [Testes da sonda](../Backend/evals/diagnostics/ref05a-system/test_system_probe.py) · [Testes do executor](../Backend/evals/diagnostics/ref05a-phase-b/test_phase_b.py)

Para reproduzir o controle positivo sobre um mount real em uma sessão Linux com gerenciador de usuário ativo, use uma fixture descartável.

```sh
probe="$PWD/Backend/evals/diagnostics/ref05a-system/system_probe.py"
fixture=$(mktemp -d /dev/shm/ref05a-credential.XXXXXX)
trap 'rm -f -- "$fixture/fixture"; rmdir -- "$fixture"' EXIT
printf '%s' 'public synthetic credential fixture' > "$fixture/fixture"
chmod 0400 "$fixture/fixture"
code=$(cat <<'PY'
import json, os, runpy, sys
from pathlib import Path
path = Path(sys.argv[2]) / "fixture"
checks = runpy.run_path(sys.argv[1])["inspect_credential"](path, os.geteuid(), str(path.parent))
print(json.dumps(checks, sort_keys=True))
raise SystemExit(0 if all(item["status"] == "passed" for item in checks.values()) else 1)
PY
)
systemd-run --user --wait --pipe --collect --quiet \
  --property=PrivateNetwork=yes --property=PrivateUsers=yes --property=NoNewPrivileges=yes \
  --property=MemoryDenyWriteExecute=yes "--property=ReadOnlyPaths=$fixture" \
  /usr/bin/python3 -I -B -c "$code" "$probe" "$fixture"
```

Passaram 32 testes Python (29 da sonda e 3 do executor), a validação estática da unidade e os 1.199 testes do Backend com HEAD fixo em `32f3e58`. O controle em unidade transitória de usuário no WSL2 confirmou 17/17 verificações no mount real da fixture. Typecheck, build e `git diff --check` passaram. As avaliações conservaram 338/338 assertions especializadas, 329/329 adversariais, 35/35 históricas e 14/14 clínicas prioritárias, com os quatro baselines intactos e sem regressão.

O controle positivo usa UID da sessão, caminho temporário e `ReadOnlyPaths`. Ele comprova a instrumentação no mount sintético. O caminho fixo, a entrega por `LoadCredential`, o UID dedicado e a unidade de sistema efetiva exigem nova medição autorizada com fixture. A próxima rodada administrativa deve verificar esses fatores no ambiente real, preservar o primeiro resultado e interromper o ciclo de vida se qualquer propriedade falhar ou ficar sem avaliação. A REF-05A.4 não repetiu a Fase B, não acessou credenciais reais e não alterou a evidência anterior.
