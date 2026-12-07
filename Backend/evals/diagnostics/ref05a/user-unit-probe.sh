#!/usr/bin/env bash
# Offline WSL/Linux audit. Uses the existing user manager and disposable files.
# Needs bash, systemd-run and Python 3. Does not contact any network endpoint.
set -euo pipefail

if [[ "$(id -u)" == 0 || ! -d "${XDG_RUNTIME_DIR:-}" ]]; then
  printf 'probe=requires_unprivileged_user_manager\n'
  exit 2
fi

umask 077
scratch=$(mktemp -d /dev/shm/ref05a.XXXXXX)
outer_tmp=$(mktemp /tmp/ref05a.XXXXXX)
listener_pid=
cleanup() {
  if [[ -n "$listener_pid" ]]; then
    kill "$listener_pid" 2>/dev/null || :
    wait "$listener_pid" 2>/dev/null || :
  fi
  rm -f -- "$outer_tmp" "$scratch/runtime/sample" "$scratch/runtime/probe-write" \
    "$scratch/reports/probe-write" "$scratch/probe.py" "$scratch/worker" "$scratch/port"
  rmdir -- "$scratch/runtime" "$scratch/reports" "$scratch"
}
trap cleanup EXIT
mkdir -- "$scratch/runtime" "$scratch/reports"
printf 'synthetic\n' > "$scratch/runtime/sample"

cat > "$scratch/probe.py" <<'PY'
import errno
import os
import socket
import sys
from pathlib import Path

root = Path(sys.argv[1])
outer_tmp, outer_net, uid, home, port = sys.argv[2:]
status = dict(line.split(":", 1) for line in Path("/proc/self/status").read_text().splitlines())

def report(name, result):
    print(f"{name}={'yes' if result else 'no'}")

def can_write(directory):
    try:
        (directory / "probe-write").touch(exist_ok=False)
        return True
    except OSError as exc:
        if exc.errno not in (errno.EACCES, errno.EPERM, errno.EROFS):
            raise
        return False

report("same_unprivileged_uid", os.getuid() == os.geteuid() == int(uid) != 0)
report("no_new_privileges", status["NoNewPrivs"].strip() == "1")
report("zero_capability_bounding_set", int(status["CapBnd"], 16) == 0)
report("zero_effective_and_ambient_capabilities",
       int(status["CapEff"], 16) == int(status["CapAmb"], 16) == 0)
report("distinct_network_namespace", os.readlink("/proc/self/ns/net") != outer_net)
report("only_loopback_interface", {name for _, name in socket.if_nameindex()} == {"lo"})
try:
    with socket.create_connection(("127.0.0.1", int(port)), timeout=1):
        reachable = True
except OSError:
    reachable = False
report("outer_loopback_listener_blocked", not reachable)
report("outer_tmp_marker_hidden", not os.path.exists(outer_tmp))
report("runtime_sample_readable", (root / "runtime" / "sample").read_text() == "synthetic\n")
report("runtime_write_denied", not can_write(root / "runtime"))
report("reports_write_allowed", can_write(root / "reports"))
report("home_traversal_denied", not os.access(home, os.X_OK))
report("windows_mount_traversal_denied", not os.access("/mnt/c", os.X_OK))
report("wsl_mount_traversal_denied", not os.access("/mnt/wsl", os.X_OK))
report("interop_socket_directory_hidden", not os.access("/run/WSL", os.X_OK))
report("synthetic_runtime_override_removed", "REF05A_UNTRUSTED_FLAG" not in os.environ)
PY

common=(--user --wait --pipe --collect --quiet
  --property=NoNewPrivileges=yes --property=PrivateNetwork=yes --property=PrivateTmp=yes)
hardening=(--property=PrivateUsers=yes --property=ProtectHome=yes --property=ProtectSystem=strict
  "--property=ReadOnlyPaths=$scratch/runtime" "--property=ReadWritePaths=$scratch/reports"
  '--property=InaccessiblePaths=-/mnt/c -/mnt/wsl -/mnt/wslg -/run/WSL'
  --property=CapabilityBoundingSet= --property=RestrictSUIDSGID=yes
  --property=UnsetEnvironment=REF05A_UNTRUSTED_FLAG)
/usr/bin/python3 - "$scratch/port" <<'PY' &
import socket
import sys
from pathlib import Path
with socket.socket(socket.AF_INET) as listener:
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    Path(sys.argv[1]).write_text(str(listener.getsockname()[1]))
    while True:
        peer, _ = listener.accept()
        peer.close()
PY
listener_pid=$!
for _ in {1..50}; do
  if [[ -s "$scratch/port" ]]; then break; fi
  sleep 0.04
done
port=$(< "$scratch/port")
/usr/bin/python3 -c 'import socket, sys; socket.create_connection(("127.0.0.1", int(sys.argv[1])), 1).close()' "$port"
printf 'outer_loopback_control_reachable=yes\n'
args=("$scratch/probe.py" "$scratch" "$outer_tmp" "$(readlink /proc/self/ns/net)" "$(id -u)" "$HOME" "$port")

run_profile() {
  local profile="$1" code=0
  shift
  printf 'profile=%s\n' "$profile"
  systemd-run "${common[@]}" "$@" --setenv=REF05A_UNTRUSTED_FLAG=synthetic \
    /usr/bin/python3 "${args[@]}" || code=$?
  printf 'profile_exit=%s\n' "$code"
  rm -f -- "$scratch/runtime/probe-write" "$scratch/reports/probe-write"
}

run_profile basic
run_profile hardened "${hardening[@]}"

# Timeout and process-tree cleanup are scoped to the transient user unit.
timeout_exit=0
systemd-run "${common[@]}" --property=RuntimeMaxSec=2s --property=TimeoutStopSec=3s \
  --property=KillMode=control-group /usr/bin/bash -c \
  'sleep 30 & printf "%s\n" "$!" > "$1"; wait' _ "$scratch/worker" || timeout_exit=$?
printf 'timeout_exit=%s\n' "$timeout_exit"
if [[ -s "$scratch/worker" ]]; then
  read -r pid < "$scratch/worker"
  if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && ! kill -0 "$pid" 2>/dev/null; then
    printf 'timed_worker_gone=yes\n'
  else
    printf 'timed_worker_gone=no\n'
  fi
else
  printf 'timed_worker_gone=not_measured\n'
fi
