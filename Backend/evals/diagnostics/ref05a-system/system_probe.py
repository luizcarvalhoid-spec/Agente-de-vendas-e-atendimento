"""Inside-unit diagnostic. Reads no credential bytes and makes no connections."""

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import pwd
import re
import runpy
import stat
import subprocess
import sys

ROOT = Path("/opt/openrouter-canary")
RELEASE = ROOT / "release"
BACKEND = RELEASE / "Backend"
REPORTS = Path("/var/log/openrouter-canary-diagnostic")
CREDENTIAL = Path("/run/credentials/openrouter-canary.service/openrouter-api-key")
PIN = ROOT / "release-pin.json"


def inspect_credential(path, expected_uid):
    if path.resolve(strict=True) != path or not stat.S_ISREG(path.lstat().st_mode):
        return False
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        return (
            stat.S_ISREG(info.st_mode)
            and info.st_nlink == 1
            and info.st_uid == expected_uid
            and 26 <= info.st_size <= 256
            and stat.S_IMODE(info.st_mode) & 0o077 == 0
            and bool(info.st_mode & stat.S_IRUSR)
            and bool(os.fstatvfs(fd).f_flag & os.ST_RDONLY)
        )
    finally:
        os.close(fd)


def protected_path(path, anchor=ROOT.parent):
    if not path.is_relative_to(anchor) or path.resolve(strict=True) != path:
        return False
    return all(
        os.statvfs(item).f_flag & os.ST_RDONLY and not os.access(item, os.W_OK)
        for item in (path, *path.parents)
        if item.is_relative_to(anchor)
    )


def matches_system_cgroup(raw, expected):
    if not isinstance(expected, str):
        return False
    target = PurePosixPath(expected)
    return (
        str(target) == expected and target.is_absolute()
        and len(target.parts) >= 3 and target.parts[:2] == ("/", "system.slice")
        and ".." not in target.parts and target.name == "openrouter-canary.service"
        and all(part.endswith(".slice") for part in target.parts[1:-1])
        and raw.splitlines() == [f"0::{expected}"]
    )


def runtime_group_matches():
    return (
        protected_path(PIN)
        and matches_system_cgroup(
            Path("/proc/self/cgroup").read_text(), json.loads(PIN.read_text()).get("control_group")
        )
    )


def has_zero_capabilities(status):
    return all(int(status[name], 16) == 0 for name in ("CapEff", "CapPrm", "CapAmb", "CapBnd"))


def release_matches():
    pin = json.loads(PIN.read_text())
    revision = pin["revision"]
    lock_sha = pin["lockfile_sha256"]
    if re.fullmatch(r"[a-f0-9]{40}", revision) is None or re.fullmatch(r"[a-f0-9]{64}", lock_sha) is None:
        return False
    actual = subprocess.run(
        ["/usr/bin/git", "-c", f"safe.directory={RELEASE}", "-C", str(RELEASE),
         "rev-parse", "--verify", "HEAD"],
        env={"PATH": "/usr/bin:/bin", "GIT_CONFIG_NOSYSTEM": "1",
             "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_OPTIONAL_LOCKS": "0"},
        capture_output=True, check=True, text=True, timeout=3,
    ).stdout.strip()
    lock = (BACKEND / "pnpm-lock.yaml").read_bytes()
    installed_lock = (BACKEND / "node_modules/.pnpm/lock.yaml").read_bytes()
    return actual == revision and hashlib.sha256(lock).hexdigest() == lock_sha and lock == installed_lock


def private_reports(path, uid):
    info = path.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != uid
            or stat.S_IMODE(info.st_mode) != 0o700 or path.resolve(strict=True) != path):
        return False
    return os.access(path, os.W_OK | os.X_OK)


def read_check(check):
    try:
        return bool(check())
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
        return False


def main():
    uid = os.geteuid()
    try:
        account = pwd.getpwnam("openrouter-canary")
    except KeyError:
        account = None
    identity = account is not None and account.pw_uid == os.getuid() == uid != 0
    cgroup = identity and read_check(runtime_group_matches)
    checks = {"dedicated_uid": identity, "system_unit_cgroup": cgroup}
    if identity and cgroup:
        status = dict(line.split(":", 1) for line in Path("/proc/self/status").read_text().splitlines())
        checks.update({
            "dedicated_group": os.getgid() == os.getegid() == account.pw_gid
            and set(os.getgroups()) <= {account.pw_gid},
            "no_new_privileges": status.get("NoNewPrivs", "").strip() == "1",
            "zero_capabilities": read_check(lambda: has_zero_capabilities(status)),
            "release_and_installed_lock_match": read_check(release_matches),
            "code_read_only": read_check(lambda: protected_path(BACKEND / "src/agent/chat-service.ts")),
            "dependencies_read_only": read_check(lambda: protected_path(BACKEND / "node_modules/.pnpm/lock.yaml")),
            "lock_and_git_read_only": read_check(
                lambda: (RELEASE / ".git").is_dir() and protected_path(RELEASE / ".git/HEAD")
                and protected_path(BACKEND / "pnpm-lock.yaml")
            ),
            "runtime_and_pin_read_only": read_check(
                lambda: protected_path(ROOT / "runtime/bin/node") and protected_path(PIN)
            ),
            "private_reports": read_check(lambda: private_reports(REPORTS, uid)),
            "operator_home_hidden": not os.access("/home", os.X_OK) and not os.access("/root", os.X_OK),
            "host_mounts_hidden": not any(os.access(path, os.X_OK) for path in ("/mnt", "/media", "/run/media")),
            "interop_hidden": "WSL_INTEROP" not in os.environ and not any(
                os.access(path, os.X_OK) for path in ("/run/WSL", "/run/WSLg", "/proc/sys/fs/binfmt_misc")
            ),
            "loopback_only": read_check(
                lambda: {line.split(":", 1)[0].strip()
                         for line in Path("/proc/self/net/dev").read_text().splitlines()[2:]} == {"lo"}
            ),
            "credential_mount": read_check(
                lambda: os.environ.get("CREDENTIALS_DIRECTORY") == str(CREDENTIAL.parent)
                and not os.access(CREDENTIAL.parent, os.W_OK)
                and inspect_credential(CREDENTIAL, uid)
            ),
        })

    passed = all(checks.values())
    record = {"scope": "system_diagnostic_only", "checks_passed": passed, "checks": checks}
    print(json.dumps(record, sort_keys=True), flush=True)
    fixture = ROOT / "fixtures" / "phase-b-mode"
    if passed and fixture.exists():
        if not read_check(lambda: protected_path(fixture)):
            return 1
        diagnostics = RELEASE / "Backend/evals/diagnostics/ref05a-phase-b/service_checks.py"
        if not read_check(lambda: protected_path(diagnostics)):
            return 1
        return runpy.run_path(str(diagnostics))["run"](fixture.read_text().strip())
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
