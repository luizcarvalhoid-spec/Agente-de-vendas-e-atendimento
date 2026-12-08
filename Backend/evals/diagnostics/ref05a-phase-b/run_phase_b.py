"""Runs the single authorized synthetic system-unit exercise and rolls back owned resources."""

import errno
import hashlib
import json
import os
from pathlib import Path
import pwd
import grp
import re
import shutil
import subprocess
import sys
import time

NAME = "openrouter-canary"
UNIT = NAME + ".service"
UID = GID = 875
ROOT = Path("/opt/openrouter-canary")
RELEASE = ROOT / "release"
REPORTS = Path("/var/log/openrouter-canary-diagnostic")
UNIT_FILE = Path("/etc/systemd/system") / UNIT
CREDENTIAL_DIR = Path("/run/credentials") / UNIT
OPERATIONAL_LEDGER = Path("/var/lib/openrouter-canary")
CGROOT = Path("/sys/fs/cgroup")
BRANCH = "codex/ref-05a-phase-b-isolation"
DIAGNOSTICS = "Backend/evals/diagnostics/ref05a-system"
PROPERTIES = (
    "LoadState", "UnitFileState", "ActiveState", "User", "Group", "Slice", "ControlGroup",
    "Delegate", "NoNewPrivileges", "PrivateUsers", "PrivateNetwork", "PrivateTmp", "ProtectHome",
    "ProtectSystem", "ProtectControlGroups", "RestrictAddressFamilies", "IPAddressDeny",
    "KillMode", "RuntimeMaxUSec", "TimeoutStopUSec", "TasksMax", "MemoryMax", "CPUQuotaPerSecUSec",
)
INSTALL_PATHS = (
    ROOT, REPORTS, UNIT_FILE, UNIT_FILE.with_suffix(".service.d"),
    Path("/run/systemd/system") / UNIT, Path("/run/systemd/system") / (UNIT + ".d"),
    CREDENTIAL_DIR, OPERATIONAL_LEDGER,
)
SUBPROCESS_ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C",
                  "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null",
                  "GIT_TERMINAL_PROMPT": "0", "GIT_ALLOW_PROTOCOL": "file"}


def execute(*args, check=True, timeout=30):
    return subprocess.run(args, check=check, text=True, capture_output=True,
                          timeout=timeout, env=SUBPROCESS_ENV)


def properties(unit, *keys):
    values = execute("systemctl", "show", "--no-pager", unit, *(f"--property={key}" for key in keys)).stdout
    return dict(line.split("=", 1) for line in values.splitlines() if "=" in line)


def account_present(lookup, key):
    try:
        lookup(key)
        return True
    except KeyError:
        return False


def identities():
    return {
        "account_name_occupied": account_present(pwd.getpwnam, NAME),
        "group_name_occupied": account_present(grp.getgrnam, NAME),
        "uid_occupied": account_present(pwd.getpwuid, UID),
        "gid_occupied": account_present(grp.getgrgid, GID),
    }


def host_snapshot():
    return {
        "unit": properties(UNIT, "LoadState", "ActiveState", "UnitFileState", "FragmentPath", "DropInPaths"),
        "paths_present": {str(path): os.path.lexists(path) for path in INSTALL_PATHS},
        "identities": identities(),
    }


def preconditions(snapshot, bundle, revision):
    if (any(snapshot["paths_present"].values()) or any(snapshot["identities"].values())
            or snapshot["unit"]["LoadState"] != "not-found" or snapshot["unit"]["ActiveState"] != "inactive"):
        raise RuntimeError("preexisting_resource")
    for path in (ROOT.parent, REPORTS.parent, UNIT_FILE.parent, CREDENTIAL_DIR.parent.parent):
        info = path.stat()
        if path.resolve(strict=True) != path or info.st_uid != 0 or info.st_mode & 0o002:
            raise RuntimeError("unsafe_parent")
    if execute("stat", "-fc", "%T", str(CGROOT)).stdout.strip() != "cgroup2fs":
        raise RuntimeError("unsupported_cgroup")
    if execute("findmnt", "-n", "-o", "FSTYPE", "-T", "/opt").stdout.strip() != "ext4":
        raise RuntimeError("unsupported_release_filesystem")
    if shutil.disk_usage("/opt").free < 128 * 1024 * 1024:
        raise RuntimeError("insufficient_space")
    if execute("git", "bundle", "list-heads", str(bundle)).stdout.strip() != f"{revision} refs/heads/{BRANCH}":
        raise RuntimeError("unexpected_bundle_head")
    if passwd_uid_processes(UID):
        raise RuntimeError("preexisting_process")


def passwd_uid_processes(uid):
    result = set()
    for pid in Path("/proc").iterdir():
        if not pid.name.isdecimal():
            continue
        try:
            with (pid / "status").open() as stream:
                if any(line.startswith("Uid:") and str(uid) in line.split()[1:] for line in stream):
                    result.add(int(pid.name))
        except (FileNotFoundError, ProcessLookupError):
            pass
    return result


def pid_identity(pid):
    try:
        fields = (Path("/proc") / str(pid) / "stat").read_text().rsplit(")", 1)[1].split()
    except (FileNotFoundError, ProcessLookupError):
        return None
    return fields[0], int(fields[19])


def poll(function, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        found = function()
        if found:
            return found
        time.sleep(0.035)
    return None


def group_state(path):
    try:
        value = dict(line.split() for line in (path / "cgroup.events").read_text().splitlines()).get("populated")
    except FileNotFoundError:
        return "removed" if not path.exists() else "unknown"
    return {"0": "empty", "1": "populated"}.get(value, "unknown")


def stopped_status():
    current = properties(UNIT, "ActiveState", "Result", "ExecMainCode", "ExecMainStatus")
    if current.get("ActiveState") in {"inactive", "failed"}:
        return current
    return None


def journal_record(invocation, fixture):
    if not re.fullmatch(r"[0-9a-f]{32}", invocation or ""):
        return {"available": False, "fixture_in_journal": None}
    journal = execute("journalctl", "--no-pager", "-o", "cat", f"_SYSTEMD_INVOCATION_ID={invocation}", check=False)
    for line in journal.stdout.splitlines():
        if line.startswith('{"checks"'):
            try:
                item = json.loads(line)
            except ValueError:
                continue
            if item.get("scope") == "system_diagnostic_only":
                baseline = {"checks_passed": item.get("checks_passed"), "checks": item.get("checks")}
                if "credential_diagnostics" in item:
                    baseline["credential_diagnostics"] = item["credential_diagnostics"]
                return {"available": True, "fixture_in_journal": fixture in journal.stdout, "baseline": baseline}
    return {"available": bool(journal.stdout), "fixture_in_journal": fixture in journal.stdout,
            "baseline": None}


def other_uid_open(main_pid):
    # Enter only the target mount namespace, then drop to the standard unprivileged nobody account.
    code = (
        "import errno,os,sys\n"
        "try: fd=os.open(sys.argv[1],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)\n"
        "except OSError as e: sys.exit(20 if e.errno in (errno.EACCES,errno.EPERM) else 21)\n"
        "os.close(fd); sys.exit(22)"
    )
    nobody = pwd.getpwnam("nobody")
    r = execute("nsenter", f"--mount=/proc/{main_pid}/ns/mnt", "--",
                "/usr/bin/setpriv", f"--reuid={nobody.pw_uid}", f"--regid={nobody.pw_gid}",
                "--clear-groups", "--no-new-privs", "--inh-caps=-all", "--ambient-caps=-all", "--bounding-set=-all",
                "/usr/bin/python3", "-I", "-B", "-c", code,
                str(CREDENTIAL_DIR / "openrouter-api-key"), check=False, timeout=4)
    return {20: "denied", 21: "path_unavailable", 22: "unexpected_open"}.get(r.returncode, "not_tested")


def provisioned_checks(mode, expected_group, fixture):
    mode_path = ROOT / "fixtures/phase-b-mode"
    mode_path.write_text(mode)
    directory = REPORTS / mode
    record = {"scenario": mode, "status": "failed"}
    execute("systemctl", "start", UNIT, check=False, timeout=10)
    initial = properties(UNIT, "MainPID", "ControlGroup", "InvocationID", "ActiveState", "Result")
    record["journal"] = journal_record(initial.get("InvocationID"), fixture)
    ready = poll(lambda: (directory / "ready.json").is_file() or stopped_status(), 8)
    if not ready or not (directory / "ready.json").is_file():
        record["terminal"] = stopped_status()
        current = properties(UNIT, "InvocationID")
        # Retain the original invocation even when a failed unit clears that property.
        record["journal"] = journal_record(initial.get("InvocationID") or current.get("InvocationID"), fixture)
        record["failure"] = "probe_did_not_reach_fixture"
        return record

    details = json.loads((directory / "ready.json").read_text())
    group = CGROOT / expected_group.lstrip("/")
    active = properties(UNIT, "MainPID", "ControlGroup", "InvocationID")
    record["journal"] = journal_record(active.get("InvocationID"), fixture)
    if mode == "checks":
        record["observations"] = details
        if not details.get("checks_passed"):
            record["failure"] = "fixture_check_failed"
            return record
    main_pid = int(active.get("MainPID", "0"))
    if not main_pid or active.get("ControlGroup") != expected_group or group_state(group) != "populated":
        record["failure"] = "active_cgroup_identity_mismatch"
        return record
    if (Path("/proc") / str(main_pid) / "cgroup").read_text().strip() != f"0::{expected_group}":
        record["failure"] = "process_cgroup_mismatch"
        return record

    pids = [main_pid] if mode == "checks" else [details["main_pid"], details["child_pid"]]
    members = set(map(int, (group / "cgroup.procs").read_text().split()))
    identities_at_start = {pid: pid_identity(pid) for pid in pids}
    if pids[0] != main_pid or not set(pids) <= members or not all(identities_at_start.values()):
        record["failure"] = "initial_membership_missing"
        return record
    record["initial_members_verified"] = len(pids)

    if mode == "checks":
        status = (Path("/proc") / str(main_pid) / "status").read_text().splitlines()
        fields = ("Uid", "Gid", "Groups", "CapEff", "CapPrm", "CapAmb", "CapBnd", "NoNewPrivs")
        record["process_security"] = {
            key: line.split(":", 1)[1].strip() for line in status
            if (key := line.split(":", 1)[0]) in fields
        }
        record["distinct_network_namespace"] = (
            (Path("/proc") / str(main_pid) / "ns/net").readlink() != Path("/proc/self/ns/net").readlink()
        )
        record["other_uid_open"] = other_uid_open(main_pid)
        record["fixture_in_arguments"] = fixture.encode() in (Path("/proc") / str(main_pid) / "cmdline").read_bytes()
        if (record["other_uid_open"] != "denied" or not record["distinct_network_namespace"]
                or record["fixture_in_arguments"] or record["journal"]["fixture_in_journal"] is not False):
            record["failure"] = "external_boundary_check_failed"
            return record
        (directory / "end").touch()
    else:
        (directory / "armed").touch()
        if mode == "voluntary":
            (directory / "cancel").touch()
        elif mode == "sigterm":
            execute("systemctl", "kill", "--kill-whom=all", "--signal=SIGTERM", UNIT)
        elif mode == "lingering_child":
            (directory / "end").touch()

    armed_at = time.monotonic()
    record["terminal"] = poll(stopped_status, 20)
    if not record["terminal"]:
        record["failure"] = "unit_did_not_stop"
    poll(lambda: group_state(group) in {"empty", "removed"}, 2)
    if mode not in {"checks", "normal"}:
        time.sleep(max(0.0, armed_at + (16.8 if mode == "timeout" else 2.8) - time.monotonic()))

    record["final_cgroup"] = group_state(group)
    endings = []
    for pid, original in identities_at_start.items():
        current = pid_identity(pid)
        if current is None or current[1] != original[1]:
            endings.append("gone")
        else:
            endings.append("zombie" if current[0] in {"Z", "X"} else "alive")
    record["final_processes"] = endings
    record["late_marker"] = (directory / "fork-marker").exists()
    record["fixture_in_report"] = fixture in (directory / "ready.json").read_text()
    terminal = record["terminal"] or {}
    expected = terminal.get("Result") == ("timeout" if mode == "timeout" else "success")
    if (expected and record["final_cgroup"] in {"empty", "removed"} and set(endings) == {"gone"}
            and record["late_marker"] == (mode == "normal") and not record["fixture_in_report"]):
        record["status"] = "passed"
    return record


def sudo_denied(policy, name):
    message = (policy.stdout + policy.stderr).strip()
    # sudo-rs can successfully list an explicit denial (exit 0).
    return (
        policy.returncode in {0, 1}
        and re.fullmatch(rf"User {re.escape(name)} is not allowed to run sudo on \S+\.", message) is not None
    )


def perform(bundle, revision):
    result = {"round": "ref05a3-wsl2", "revision": revision, "initial": host_snapshot(), "scenarios": []}
    created = {"group": False, "account": False, "root": False, "unit": False}
    unit_bytes = None
    stage = "inventory"
    fixture = "sk" + "-or-v1-" + "synthetic_phase_b_fixture_only"
    try:
        preconditions(result["initial"], bundle, revision)
        stage = "group"
        execute("groupadd", "--system", "--gid", str(GID), NAME)
        created["group"] = True
        stage = "account"
        execute("useradd", "--system", "--uid", str(UID), "--gid", str(GID), "--no-create-home",
                "--no-log-init", "--home-dir", "/nonexistent", "--shell", "/usr/sbin/nologin", NAME)
        created["account"] = True
        policy = execute("sudo", "-n", "-l", "-U", NAME, check=False)
        result["sudo_policy"] = "denied" if sudo_denied(policy, NAME) else "not_proven"
        result["sudo_list_exit"] = policy.returncode
        if result["sudo_policy"] != "denied":
            raise RuntimeError("sudo_policy_not_denied")

        stage = "release"
        ROOT.mkdir(mode=0o755)
        created["root"] = True
        (ROOT / ".phase-b-round").write_text(result["round"])
        execute("git", "clone", "--quiet", "--branch", BRANCH, str(bundle), str(RELEASE), timeout=50)
        execute("git", "-C", str(RELEASE), "remote", "remove", "origin")
        if (execute("git", "-C", str(RELEASE), "rev-parse", "HEAD").stdout.strip() != revision
                or execute("git", "-C", str(RELEASE), "status", "--porcelain").stdout):
            raise RuntimeError("release_revision_or_status")
        lock = (RELEASE / "Backend/pnpm-lock.yaml").read_bytes()
        install_lock = RELEASE / "Backend/node_modules/.pnpm/lock.yaml"
        install_lock.parent.mkdir(parents=True)
        install_lock.write_bytes(lock)
        (ROOT / "runtime/bin").mkdir(parents=True)
        (ROOT / "runtime/bin/node").write_text("Diagnostic placeholder, not an executable Node runtime.\n")
        (ROOT / "fixtures").mkdir()
        fixture_file = ROOT / "fixtures/diagnostic-credential"
        fd = os.open(fixture_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w") as handle:
            handle.write(fixture)
        result["release"] = {
            "filesystem": "ext4", "git_revision": revision, "clean_clone_verified": True,
            "lockfile_sha256": hashlib.sha256(lock).hexdigest(),
            "installed_lock_matches": install_lock.read_bytes() == lock,
            "runtime_scope": "synthetic_mount_fixtures_only",
        }

        stage = "install"
        unit_bytes = (RELEASE / DIAGNOSTICS / UNIT).read_bytes()
        with UNIT_FILE.open("xb") as installed:
            created["unit"] = True
            installed.write(unit_bytes)
        execute("systemd-analyze", "verify", "--man=no", "--generators=no", str(UNIT_FILE))
        execute("systemctl", "daemon-reload")
        result["installed_unit"] = {"sha256": hashlib.sha256(unit_bytes).hexdigest(), "syntax": "passed",
                                    "properties": properties(UNIT, *PROPERTIES)}
        props = result["installed_unit"]["properties"]
        if (props.get("LoadState") != "loaded" or props.get("UnitFileState") != "static"
                or props.get("User") != NAME or props.get("Group") != NAME
                or props.get("PrivateNetwork") != "yes" or props.get("ProtectHome") != "yes"
                or props.get("RestrictAddressFamilies", "").strip() != "AF_UNIX"
                or set(props.get("IPAddressDeny", "").split()) not in ({"any"}, {"0.0.0.0/0", "::/0"})
                or props.get("Delegate") != "no" or props.get("Slice") != "system.slice"):
            raise RuntimeError("loaded_properties_mismatch")
        slice_group = properties(props["Slice"], "ControlGroup").get("ControlGroup")
        if slice_group != "/system.slice":
            raise RuntimeError("slice_cgroup_unverified")
        expected_group = f"{slice_group}/{UNIT}"
        (ROOT / "release-pin.json").write_text(json.dumps({
            "revision": revision, "lockfile_sha256": result["release"]["lockfile_sha256"],
            "control_group": expected_group,
        }))
        result["expected_control_group"] = expected_group

        for stage in ("checks", "normal", "voluntary", "sigterm", "timeout", "lingering_child"):
            observed = provisioned_checks(stage, expected_group, fixture)
            result["scenarios"].append(observed)
            if observed["status"] != "passed":
                raise RuntimeError("scenario_failed")
        result["status"] = "passed"
    except (OSError, RuntimeError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as error:
        result["status"] = "failed"
        result["first_failure"] = {
            "stage": stage, "type": type(error).__name__,
            "reason": str(error) if type(error) is RuntimeError else None,
            "exit_code": getattr(error, "returncode", None), "errno": getattr(error, "errno", None),
        }
    finally:
        result["rollback"] = rollback(created, unit_bytes, result.get("expected_control_group"))
    return result


def rollback(created, unit_bytes, expected_group):
    data = {"actions": {}}
    actions = data["actions"]
    try:
        if created["unit"]:
            actions["stop"] = execute("systemctl", "stop", UNIT, check=False, timeout=8).returncode == 0
            stopped = stopped_status()
            group_clear = not expected_group or group_state(CGROOT / expected_group.lstrip("/")) in {"empty", "removed"}
            if not stopped or not group_clear or passwd_uid_processes(UID):
                raise RuntimeError("active_process_or_cgroup")
            if UNIT_FILE.is_symlink() or UNIT_FILE.read_bytes() != unit_bytes:
                raise RuntimeError("unit_file_changed")
            execute("systemctl", "reset-failed", UNIT, check=False)
            UNIT_FILE.unlink()
            actions["unit_removed"] = True
            execute("systemctl", "daemon-reload")
            if REPORTS.exists():
                if REPORTS.resolve(strict=True) != REPORTS or REPORTS.stat().st_uid != UID:
                    raise RuntimeError("reports_ownership_unproven")
                shutil.rmtree(REPORTS)
                actions["reports_removed"] = True
        if created["root"]:
            if ROOT.resolve(strict=True) != ROOT or (ROOT / ".phase-b-round").read_text() != "ref05a3-wsl2":
                raise RuntimeError("release_ownership_unproven")
            shutil.rmtree(ROOT)
            actions["release_removed"] = True
        if created["account"]:
            if pwd.getpwnam(NAME).pw_uid != UID or passwd_uid_processes(UID):
                raise RuntimeError("account_ownership_unproven")
            execute("userdel", NAME)
            actions["account_removed"] = True
        if created["group"]:
            if account_present(grp.getgrnam, NAME):
                if grp.getgrnam(NAME).gr_gid != GID:
                    raise RuntimeError("group_ownership_unproven")
                execute("groupdel", NAME)
            actions["group_removed"] = True
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        data["failure"] = str(error) if type(error) is RuntimeError else type(error).__name__
    data["final"] = host_snapshot()
    data["service_uid_process_count"] = len(passwd_uid_processes(UID)) if created["account"] else None
    if any(created.values()) and "failure" not in data:
        if (any(data["final"]["paths_present"].values()) or any(data["final"]["identities"].values())
                or data["final"]["unit"]["LoadState"] != "not-found" or data["service_uid_process_count"] not in {None, 0}):
            data["failure"] = "residual_resource"
    return data


if __name__ == "__main__":
    if os.geteuid() != 0 or len(sys.argv) != 3 or not re.fullmatch(r"[0-9a-f]{40}", sys.argv[2]):
        sys.exit(2)
    os.umask(0o022)
    evidence = perform(Path(sys.argv[1]).resolve(strict=True), sys.argv[2])
    print(json.dumps(evidence, indent=2))
    sys.exit(0 if evidence["status"] == "passed" and "failure" not in evidence["rollback"] else 1)
