"""Unprivileged cgroup lifecycle exercise for disposable systemd user units."""

import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tempfile
import time

CGROUP_ROOT = Path("/sys/fs/cgroup")
SCENARIOS = ("normal", "voluntary", "sigterm", "timeout", "lingering_child")
DELAYED_FORK = 4.0


def poll(predicate, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.03)
    raise TimeoutError("fixture observation window expired")


def control_group(unit, raw):
    path = PurePosixPath(raw.strip())
    if (not path.is_absolute() or ".." in path.parts or len(path.parts) < 3
            or path.parts[1] != "user.slice" or path.name != unit):
        raise ValueError("unexpected control group for transient user unit")
    return CGROUP_ROOT.joinpath(*path.parts[1:])


def process_identity(pid):
    try:
        fields = (Path("/proc") / str(pid) / "stat").read_text().rsplit(")", 1)[1].split()
    except FileNotFoundError:
        return None
    return fields[0], int(fields[19])


def process_state(pid, start_ticks):
    identity = process_identity(pid)
    if identity is None or identity[1] != start_ticks:
        return "gone"
    return "zombie" if identity[0] in {"Z", "X"} else "alive"


def group_state(group):
    try:
        events = dict(line.split() for line in (group / "cgroup.events").read_text().splitlines())
    except FileNotFoundError:
        return "removed" if not group.exists() else "unknown"
    return {"0": "empty", "1": "populated"}.get(events.get("populated"), "unknown")


def child(root, scenario):
    poll(lambda: (root / "armed").exists(), 8)
    if scenario != "normal":
        time.sleep(DELAYED_FORK)
    subprocess.run([sys.executable, "-I", "-B", __file__, "mark", str(root)], check=True)
    return 0


def worker(root, scenario):
    child_process = subprocess.Popen(
        [sys.executable, "-I", "-B", __file__, "child", str(root), scenario],
        start_new_session=True,
    )
    group_path = Path("/proc/self/cgroup").read_text().strip().removeprefix("0::")
    migration_path = CGROUP_ROOT / group_path.lstrip("/") / "cgroup.procs"
    values = dict(line.split(":", 1) for line in Path("/proc/self/status").read_text().splitlines())
    payload = {
        "pids": [os.getpid(), child_process.pid],
        "uid": os.geteuid(),
        "gid": os.getegid(),
        "additional_groups": bool(set(os.getgroups()) - {os.getegid()}),
        "no_new_privileges": values["NoNewPrivs"].strip() == "1",
        "zero_capabilities": all(int(values[name], 16) == 0 for name in ("CapEff", "CapPrm", "CapAmb", "CapBnd")),
        "cgroup_procs_read_only": migration_path.is_file() and not os.access(migration_path, os.W_OK),
    }
    pending = root / "ready.pending"
    pending.write_text(json.dumps(payload))
    pending.replace(root / "ready")
    if scenario == "voluntary":
        poll(lambda: (root / "cancel").exists(), 8)
        child_process.terminate()
        child_process.wait(timeout=2)
        return 0
    if scenario == "lingering_child":
        poll(lambda: (root / "end-parent").exists(), 8)
        return 0
    return child_process.wait(timeout=12)


def exercise(directory, fixture, scenario, nonce):
    root = directory / scenario
    root.mkdir()
    unit = f"ref05a-supervised-{nonce}-{scenario.replace('_', '-')}.service"
    runtime_limit = "2s" if scenario == "timeout" else "12s"
    command = [
        "systemd-run", "--user", "--wait", "--pipe", "--collect", "--quiet", "--unit", unit,
        "--property=Type=exec", "--property=NoNewPrivileges=yes", "--property=PrivateUsers=yes",
        "--property=PrivateNetwork=yes", "--property=CapabilityBoundingSet=",
        "--property=AmbientCapabilities=", "--property=ProtectControlGroups=yes",
        "--property=KillMode=control-group", f"--property=RuntimeMaxSec={runtime_limit}",
        "--property=TimeoutStopSec=2s", "--property=SendSIGKILL=yes",
        "/usr/bin/python3", "-I", "-B", str(fixture), "worker", str(root), scenario,
    ]
    group = None
    identities = {}
    run = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        poll(lambda: (root / "ready").is_file() or run.poll() is not None, 5)
        ready = json.loads((root / "ready").read_text())
        manager_group = subprocess.check_output(
            ["systemctl", "--user", "show", "--property=ControlGroup", "--value", unit],
            text=True, timeout=3,
        )
        group = control_group(unit, manager_group)
        members = set(map(int, (group / "cgroup.procs").read_text().split()))
        identities = {pid: process_identity(pid) for pid in ready.pop("pids")}
        if not identities.keys() <= members or not all(identities.values()) or group_state(group) != "populated":
            raise RuntimeError("initial membership could not be verified")

        (root / "armed").touch()
        armed_at = time.monotonic()
        if scenario == "voluntary":
            (root / "cancel").touch()
        elif scenario == "sigterm":
            subprocess.run(["systemctl", "--user", "kill", "--signal=SIGTERM", "--kill-whom=all", unit],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
        elif scenario == "lingering_child":
            (root / "end-parent").touch()

        run.communicate(timeout=10)
        final_group = poll(lambda: (state if (state := group_state(group)) in {"empty", "removed"} else None), 2)
        if scenario != "normal":
            time.sleep(max(0.0, armed_at + DELAYED_FORK + 0.3 - time.monotonic()))
        final_processes = [process_state(pid, ident[1]) for pid, ident in identities.items()]
        marker_seen = (root / "fork-marker").exists()
        passed = (
            set(final_processes) == {"gone"}
            and marker_seen == (scenario == "normal")
            and ready["uid"] == os.geteuid() and ready["gid"] == os.getegid()
            and ready["no_new_privileges"] and ready["zero_capabilities"]
            and ready["cgroup_procs_read_only"]
            and (scenario not in {"normal", "voluntary", "lingering_child"} or run.returncode == 0)
            and (scenario != "timeout" or run.returncode != 0)
        )
        return {
            "scenario": scenario, "status": "passed" if passed else "failed",
            "unit_kind": "transient_user", "initial_members_verified": len(identities),
            "final_cgroup": final_group, "final_processes": final_processes,
            "subprocess_marker_observed": marker_seen, "launcher_exit": run.returncode,
            "identity_and_controls": ready,
        }
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        # Only the portable failure class is recorded. Paths, PID values and output remain private.
        record = {"scenario": scenario, "status": "failed", "unit_kind": "transient_user",
                  "error_type": type(error).__name__}
        if group is not None:
            record["final_cgroup"] = group_state(group)
        if identities:
            record["final_processes"] = [
                process_state(pid, ident[1]) if ident is not None else "identity_unknown"
                for pid, ident in identities.items()
            ]
        return record
    finally:
        subprocess.run(["systemctl", "--user", "stop", unit], check=False,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
        if run.poll() is None:
            run.kill()
            run.communicate(timeout=2)


def main():
    if os.geteuid() == 0:
        return 2
    with tempfile.TemporaryDirectory(prefix="ref05a-supervised.", dir="/dev/shm") as temp:
        directory = Path(temp)
        fixture = directory / "cgroup_lifecycle.py"
        shutil.copyfile(__file__, fixture)
        nonce = directory.name.rsplit(".", 1)[-1]
        records = [exercise(directory, fixture, scenario, nonce) for scenario in SCENARIOS]
    print(json.dumps({"scope": "systemd_user_units_only", "scenarios": records}, indent=2))
    return 0 if all(record["status"] == "passed" for record in records) else 1


if __name__ == "__main__":
    if len(sys.argv) == 1:
        sys.exit(main())
    mode, path, *rest = sys.argv[1:]
    target = Path(path)
    if (os.geteuid() == 0 or target.parent.parent != Path("/dev/shm")
            or not target.parent.name.startswith("ref05a-supervised.") or target.name not in SCENARIOS):
        sys.exit(2)
    if mode == "worker":
        sys.exit(worker(Path(path), rest[0]))
    if mode == "child":
        sys.exit(child(Path(path), rest[0]))
    if mode == "mark":
        (Path(path) / "fork-marker").touch()
    else:
        sys.exit(2)
