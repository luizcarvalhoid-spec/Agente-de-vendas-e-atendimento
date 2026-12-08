"""Exercise read-only release anchors and LoadCredential in a disposable user unit."""

import errno
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile

ANCHORS = (
    "release/Backend/src/agent.ts",
    "release/Backend/node_modules/package",
    "release/Backend/pnpm-lock.yaml",
    "release/.git/HEAD",
    "runtime/bin/node",
    "release-pin.json",
)
DENIED = {errno.EACCES, errno.EPERM, errno.EROFS, errno.EBUSY}


def denied(action):
    try:
        action()
    except OSError as error:
        if error.errno in DENIED:
            return True
        raise
    return False


def open_for_write(path):
    os.close(os.open(path, os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK))


def credential_observation(unit):
    directory = os.environ.get("CREDENTIALS_DIRECTORY")
    if not directory:
        return {"status": "failed", "directory_present": False}
    parent = Path(directory)
    if parent != Path(f"/run/user/{os.geteuid()}/credentials") / unit:
        return {"status": "failed", "credential_namespace": "unexpected"}
    path = parent / "openrouter-api-key"
    namespace = "user_credentials"
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as error:
        return {"status": "failed", "credential_namespace": namespace, "open_errno": error.errno}
    try:
        info = os.fstat(fd)
        values = {
            "canonical": path.resolve(strict=True) == path,
            "regular_file": stat.S_ISREG(info.st_mode),
            "owner_matches_effective_uid": info.st_uid == os.geteuid(),
            "restrictive_mode": bool(info.st_mode & stat.S_IRUSR) and info.st_mode & 0o077 == 0,
            "one_link": info.st_nlink == 1,
            "loader_size": 26 <= info.st_size <= 256,
            "mount_read_only": bool(os.fstatvfs(fd).f_flag & os.ST_RDONLY),
            "opened_without_reading_content": True,
        }
    finally:
        os.close(fd)
    values["write_denied"] = denied(lambda: open_for_write(path))
    values["rename_denied"] = denied(lambda: path.rename(parent / "synthetic-relocation"))
    values["status"] = "passed" if all(values.values()) else "failed"
    values["credential_namespace"] = namespace
    return values


def observe(root, profile):
    if (os.geteuid() == 0 or root.parent != Path("/dev/shm")
            or not root.name.startswith("ref05a-mounts.") or profile not in {"protected_home", "home_control"}):
        return 2
    anchors = {}
    for relative in ANCHORS:
        path = root / relative
        parent_checks = [
            bool(os.statvfs(parent).f_flag & os.ST_RDONLY) and not os.access(parent, os.W_OK)
            for parent in path.parents if parent.is_relative_to(root)
        ]
        checks = {
            "readable": os.access(path, os.R_OK),
            "mount_read_only": bool(os.statvfs(path).f_flag & os.ST_RDONLY),
            "write_denied": denied(lambda: open_for_write(path)),
            "replace_denied": denied(lambda: path.with_name(path.name + ".replacement").replace(path)),
            "parents_protected": all(parent_checks),
        }
        anchors[relative] = {"status": "passed" if all(checks.values()) else "failed", **checks}
    report_directory = root / "reports"
    with (report_directory / profile).open("x"):
        pass
    record = {
        "scope": "transient_user_only",
        "profile": profile,
        "uid": os.geteuid(), "gid": os.getegid(),
        "anchors": anchors, "report_write": "passed",
        "credential": credential_observation(unit_name(root, profile)),
    }
    print(json.dumps(record, indent=2))
    return 0 if all(item["status"] == "passed" for item in anchors.values()) and record["credential"]["status"] == "passed" else 1


def unit_name(root, profile):
    return f"{root.name}-{profile}.service"


def main():
    if os.geteuid() == 0:
        return 2
    with tempfile.TemporaryDirectory(prefix="ref05a-mounts.", dir="/dev/shm") as temp:
        root = Path(temp)
        (root / "reports").mkdir(mode=0o700)
        fixture = root / "check_user_mounts.py"
        shutil.copyfile(__file__, fixture)
        for relative in ANCHORS:
            item = root / relative
            item.parent.mkdir(parents=True, exist_ok=True)
            item.touch()
            item.with_name(item.name + ".replacement").touch()
            if not os.access(item, os.W_OK):
                raise RuntimeError("disposable positive control is not writable")
        credential = root / "synthetic-credential"
        # The public filler exercises the loader's length and shape only. It is not a key.
        credential.write_text("sk" + "-or-v1-" + "synthetic_diagnostic_fixture_only")
        credential.chmod(0o600)
        results = []
        for profile, protect_home in (("protected_home", "yes"), ("home_control", "no")):
            result = subprocess.run(
                ["systemd-run", "--user", "--wait", "--pipe", "--quiet", "--collect",
                 "--unit", unit_name(root, profile),
                 "--property=PrivateUsers=yes", "--property=PrivateNetwork=yes",
                 f"--property=ProtectHome={protect_home}", "--property=ProtectSystem=strict",
                 "--property=NoNewPrivileges=yes", f"--property=ReadOnlyPaths={root}",
                 f"--property=ReadWritePaths={root / 'reports'}",
                 f"--property=LoadCredential=openrouter-api-key:{credential}",
                 "/usr/bin/python3", "-I", "-B", str(fixture), str(root), profile],
                check=False, capture_output=True, text=True, timeout=15,
            )
            record = json.loads(result.stdout) if result.stdout else {"profile": profile, "scope": "transient_user_only"}
            results.append({**record, "launcher_exit": result.returncode})
        print(json.dumps({"profiles": results}, indent=2))
        return 0 if all(item["launcher_exit"] == 0 for item in results) else 1


if __name__ == "__main__":
    sys.exit(observe(Path(sys.argv[1]), sys.argv[2]) if len(sys.argv) == 3 else main())
