"""Inside-unit diagnostic. Reads no credential bytes and makes no connections."""

import ctypes
import errno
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


CREDENTIAL_CHECKS = (
    "directory_env_present", "directory_env_matches", "directory_exists", "canonical_path",
    "directory_traversable", "directory_not_writable", "file_exists", "file_not_symbolic",
    "descriptor_open", "descriptor_metadata", "file_regular", "file_one_link",
    "file_owner_matches", "file_restricted_mode", "file_size_in_range",
    "mount_read_only", "descriptor_closed",
)


def skipped_credential_checks(blocked_by):
    return {name: {"status": "not_evaluated", "blocked_by": blocked_by} for name in CREDENTIAL_CHECKS}


def check_directory_access(path, mode):
    # os.access discards errno. An unexpected filesystem failure must not count
    # as proof that directory writes are denied.
    access = ctypes.CDLL(None, use_errno=True).access
    access.argtypes = (ctypes.c_char_p, ctypes.c_int)
    access.restype = ctypes.c_int
    if access(os.fsencode(path), mode) != 0:
        raise OSError(ctypes.get_errno(), "access")


def inspect_credential(path, expected_uid, configured_directory):
    checks = {}

    def check(name, passed):
        checks[name] = {"status": "passed" if passed else "failed"}
        return passed

    def failure(name, error):
        code = errno.errorcode.get(error.errno) if isinstance(error, OSError) else None
        checks[name] = {"status": "failed", "error_code": code or "FILESYSTEM_ERROR"}

    def measure(name, operation):
        try:
            result = operation()
        except (OSError, RuntimeError, ValueError) as error:
            failure(name, error)
            return None
        check(name, True)
        return result

    def finish(blocked_by):
        return {**skipped_credential_checks(blocked_by), **checks}

    if not check("directory_env_present", configured_directory is not None):
        return finish("directory_env_present")
    if not check("directory_env_matches", configured_directory == str(path.parent)):
        return finish("directory_env_matches")

    directory = measure("directory_exists", path.parent.stat)
    if directory is None or not check("directory_exists", stat.S_ISDIR(directory.st_mode)):
        return finish("directory_exists")

    measure("directory_traversable", lambda: check_directory_access(path.parent, os.X_OK))
    try:
        check_directory_access(path.parent, os.W_OK)
    except OSError as error:
        if error.errno in {errno.EACCES, errno.EPERM, errno.EROFS}:
            check("directory_not_writable", True)
        else:
            failure("directory_not_writable", error)
    else:
        check("directory_not_writable", False)
    if checks["directory_traversable"]["status"] != "passed":
        return finish("directory_traversable")

    info = measure("file_exists", path.lstat)
    if info is None:
        return finish("file_exists")
    if not check("file_not_symbolic", not stat.S_ISLNK(info.st_mode)):
        check("canonical_path", False)
        return finish("file_not_symbolic")
    canonical = measure("canonical_path", lambda: path.resolve(strict=True))
    if canonical is not None:
        check("canonical_path", canonical == path)
    check("file_regular", stat.S_ISREG(info.st_mode))

    # Record safe lstat metadata even if a prerequisite prevents opening the file.
    # If opened, the descriptor is the authoritative source.
    blocked_by = next(
        (name for name in ("directory_not_writable", "canonical_path", "file_regular")
         if checks[name]["status"] != "passed"),
        None,
    )
    if blocked_by is None:
        fd = measure("descriptor_open", lambda: os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK))
        if fd is None:
            blocked_by = "descriptor_open"
        else:
            try:
                descriptor_info = measure("descriptor_metadata", lambda: os.fstat(fd))
                if descriptor_info is not None:
                    info = descriptor_info
                mount = measure("mount_read_only", lambda: os.fstatvfs(fd))
                if mount is not None:
                    check("mount_read_only", bool(mount.f_flag & os.ST_RDONLY))
            finally:
                measure("descriptor_closed", lambda: os.close(fd))

    check("file_regular", stat.S_ISREG(info.st_mode))
    check("file_one_link", info.st_nlink == 1)
    check("file_owner_matches", info.st_uid == expected_uid)
    check("file_restricted_mode", bool(info.st_mode & stat.S_IRUSR) and stat.S_IMODE(info.st_mode) & 0o077 == 0)
    check("file_size_in_range", 26 <= info.st_size <= 256)
    return finish(blocked_by)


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
    credential_diagnostics = skipped_credential_checks("dedicated_uid" if not identity else "system_unit_cgroup")
    if identity and cgroup:
        credential_diagnostics = inspect_credential(CREDENTIAL, uid, os.environ.get("CREDENTIALS_DIRECTORY"))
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
            "credential_mount": all(item["status"] == "passed" for item in credential_diagnostics.values()),
        })

    passed = all(checks.values())
    record = {
        "scope": "system_diagnostic_only", "checks_passed": passed, "checks": checks,
        "credential_diagnostics": credential_diagnostics,
    }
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
