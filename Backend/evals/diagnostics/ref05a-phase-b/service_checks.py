"""Supplemental synthetic observations under the versioned system diagnostic unit."""

import errno
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import time

ROOT = Path("/opt/openrouter-canary")
REPORTS = Path("/var/log/openrouter-canary-diagnostic")
CREDENTIAL = Path("/run/credentials/openrouter-canary.service/openrouter-api-key")
CASES = {"checks", "normal", "voluntary", "sigterm", "timeout", "lingering_child"}
DENIALS = {errno.EACCES, errno.EPERM, errno.EROFS, errno.EBUSY, errno.EAFNOSUPPORT}


def wait_for(path, seconds=13):
    deadline = time.monotonic() + seconds
    while not path.exists():
        if time.monotonic() >= deadline:
            raise TimeoutError("synthetic fixture signal missing")
        time.sleep(0.035)


def open_descriptor(path, flags):
    os.close(os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK))


def denied(operation):
    try:
        operation()
    except OSError as error:
        if error.errno in DENIALS:
            return True
        raise
    return False


def open_socket(family):
    with socket.socket(family, socket.SOCK_STREAM):
        pass


def emit(directory, data):
    pending = directory / "ready.pending"
    pending.write_text(json.dumps(data))
    pending.rename(directory / "ready.json")


def fixture_checks():
    anchors = (
        "release/Backend/src/agent/chat-service.ts",
        "release/Backend/node_modules/.pnpm/lock.yaml",
        "release/Backend/pnpm-lock.yaml",
        "release/.git/HEAD",
        "runtime/bin/node",
        "release-pin.json",
    )
    readonly = {}
    for name in anchors:
        path = ROOT / name
        readable = os.access(path, os.R_OK)
        write_denied = denied(lambda: open_descriptor(path, os.O_WRONLY))
        rename_denied = write_denied and denied(lambda: path.rename(path.with_name(path.name + ".ref05a-displaced")))
        readonly[name] = {"readable": readable, "write_denied": write_denied, "rename_denied": rename_denied}
        if not all(readonly[name].values()):
            return {"anchors": readonly, "checks_passed": False}

    credential = CREDENTIAL.stat()
    cred_write_denied = denied(lambda: open_descriptor(CREDENTIAL, os.O_WRONLY))
    cred_rename_denied = cred_write_denied and denied(lambda: CREDENTIAL.rename(CREDENTIAL.with_suffix(".ref05a-displaced")))
    ip = {
        "ipv4_socket_denied": denied(lambda: open_socket(socket.AF_INET)),
        "ipv6_socket_denied": denied(lambda: open_socket(socket.AF_INET6)),
    }
    group = Path("/sys/fs/cgroup") / json.loads((ROOT / "release-pin.json").read_text())["control_group"].lstrip("/")
    migration = {
        "self_cgroup_write_denied": denied(
            lambda: open_descriptor(group / "cgroup.procs", os.O_WRONLY)
        ),
        "system_slice_write_denied": denied(
            lambda: open_descriptor(group.parent / "cgroup.procs", os.O_WRONLY)
        ),
    }
    return {
        "anchors": readonly,
        "credentials": {
            "owner_uid": credential.st_uid,
            "owner_gid": credential.st_gid,
            "file_mode": oct(stat.S_IMODE(credential.st_mode)),
            "links": credential.st_nlink,
            "write_denied": cred_write_denied,
            "rename_denied": cred_rename_denied,
        },
        "ip": ip,
        "migration": migration,
        "checks_passed": cred_write_denied and cred_rename_denied and all(ip.values()) and all(migration.values()),
    }


def run(mode):
    if os.geteuid() == 0 or mode not in CASES:
        return 2
    directory = REPORTS / mode
    directory.mkdir(mode=0o700)
    if mode == "checks":
        try:
            result = fixture_checks()
        except OSError as error:
            emit(directory, {"checks_passed": False, "errno": error.errno})
            return 1
        emit(directory, result)
        if result["checks_passed"]:
            wait_for(directory / "end", 8)
        return 0 if result["checks_passed"] else 1

    child = subprocess.Popen([sys.executable, "-I", "-B", __file__, "child", mode], start_new_session=True)
    emit(directory, {"main_pid": os.getpid(), "child_pid": child.pid})
    if mode == "voluntary":
        wait_for(directory / "cancel")
        child.terminate()
        child.wait(timeout=2)
        return 0
    if mode == "lingering_child":
        wait_for(directory / "end")
        return 0
    return child.wait(timeout=20)


if __name__ == "__main__":
    if os.geteuid() == 0 or len(sys.argv) != 3 or sys.argv[2] not in CASES - {"checks"}:
        sys.exit(2)
    operation, case = sys.argv[1:]
    directory = REPORTS / case
    if operation == "child":
        wait_for(directory / "armed")
        if case != "normal":
            time.sleep(16.5 if case == "timeout" else 2.5)
        sys.exit(subprocess.run([sys.executable, "-I", "-B", __file__, "mark", case], check=False).returncode)
    if operation == "mark":
        (directory / "fork-marker").touch()
    else:
        sys.exit(2)
