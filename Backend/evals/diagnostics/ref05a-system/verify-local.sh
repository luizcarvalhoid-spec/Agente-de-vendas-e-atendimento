#!/usr/bin/env bash
# Run in an unprivileged Linux session. No system unit is installed or started.
set -euo pipefail

if [[ "$(id -u)" == 0 ]]; then
  printf 'Run this check without administrative privileges.\n' >&2
  exit 2
fi

here=$(cd -- "$(dirname -- "$0")" && pwd -P)
export LC_ALL=C
umask 077
scratch=$(mktemp -d /dev/shm/ref05a-system.XXXXXX)
cleanup() {
  rm -f -- "$scratch/release/source" "$scratch/release/node_modules/dependency" \
    "$scratch/runtime/config" "$scratch/reports/marker" "$scratch/openrouter-canary.service"
  rmdir -- "$scratch/release/node_modules" "$scratch/release" "$scratch/runtime" "$scratch/reports" "$scratch"
}
trap cleanup EXIT
mkdir -p -- "$scratch/release/node_modules" "$scratch/runtime" "$scratch/reports"
# Store the verification copy on a Linux filesystem, even when the source is on DrvFS.
install -m 0644 -- "$here/openrouter-canary.service" "$scratch/openrouter-canary.service"
systemd-analyze verify --man=no --generators=no "$scratch/openrouter-canary.service"
printf 'system_unit_static_verify=passed\n'
/usr/bin/python3 -B "$here/test_system_probe.py"
touch -- "$scratch/release/source" "$scratch/release/node_modules/dependency" "$scratch/runtime/config"
for relative in release/source release/node_modules/dependency runtime/config; do
  test -w "$scratch/$relative"
done
printf 'outer_fixture_writable=yes\n'

systemd-run --user --wait --pipe --collect --quiet \
  --property=PrivateUsers=yes --property=NoNewPrivileges=yes \
  --property=PrivateNetwork=yes --property=PrivateTmp=yes --property=ProtectHome=yes \
  --property=ProtectSystem=strict "--property=ReadOnlyPaths=$scratch/release $scratch/runtime" \
  "--property=ReadWritePaths=$scratch/reports" /usr/bin/sh -eu -c '
    for relative in release/source release/node_modules/dependency runtime/config; do
      test -r "$1/$relative"
      test ! -w "$1/$relative"
      /usr/bin/findmnt -n -o OPTIONS --target "$1/$relative" | /usr/bin/grep -Eq "(^|,)ro(,|$)"
      printf "%s=read_only\n" "$relative"
    done
    umask 077
    : > "$1/reports/marker"
    printf "reports_write_allowed=yes\n"
  ' _ "$scratch"
