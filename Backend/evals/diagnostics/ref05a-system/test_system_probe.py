import configparser
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

import system_probe as probe

HERE = Path(__file__).parent


class UnitContractTests(unittest.TestCase):
    def test_unit_runs_only_the_fixed_synthetic_probe_with_no_network_route(self):
        config = configparser.ConfigParser(interpolation=None)
        self.assertEqual(len(config.read(HERE / "openrouter-canary.service")), 1)
        self.assertNotIn("Install", config)
        service = config["Service"]
        self.assertEqual(service["ExecStart"], "/usr/bin/python3 -I -B "
                         "/opt/openrouter-canary/release/Backend/evals/diagnostics/ref05a-system/system_probe.py")
        self.assertEqual(service["User"], "openrouter-canary")
        self.assertEqual(service["Group"], "openrouter-canary")
        for name, expected in {
            "NoNewPrivileges": "yes", "CapabilityBoundingSet": "", "AmbientCapabilities": "",
            "ProtectSystem": "strict", "ProtectHome": "yes", "ProtectControlGroups": "yes",
            "ReadOnlyPaths": "/opt/openrouter-canary", "PrivateTmp": "disconnected",
            "LogsDirectoryMode": "0700", "PrivateNetwork": "yes", "IPAddressDeny": "any",
            "RestrictAddressFamilies": "AF_UNIX", "RestrictNamespaces": "yes",
            "KillMode": "control-group", "RuntimeMaxSec": "15s", "SendSIGKILL": "yes",
        }.items():
            with self.subTest(name=name):
                self.assertEqual(service[name], expected)
        for entry in ("-/mnt", "-/run/WSL", "-/proc/sys/fs/binfmt_misc", "-/var/lib/openrouter-canary"):
            self.assertIn(entry, service["InaccessiblePaths"].split())

    def test_probe_rejects_a_process_outside_the_system_unit(self):
        result = subprocess.run([sys.executable, "-I", "-B", str(HERE / "system_probe.py")],
                                capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 1)
        record = json.loads(result.stdout)
        self.assertFalse(record["checks_passed"])
        self.assertFalse(record["checks"]["system_unit_cgroup"])
        self.assertNotIn("credential_mount", record["checks"])

    def test_wrong_uid_fails_before_accessing_operational_paths(self):
        with patch.object(probe.pwd, "getpwnam", side_effect=KeyError), redirect_stdout(io.StringIO()):
            with patch.object(probe, "inspect_credential") as credential:
                self.assertEqual(probe.main(), 1)
                credential.assert_not_called()


class FixtureFilesystemTests(unittest.TestCase):
    def test_private_report_directory_rejects_wrong_uid_and_public_mode(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            self.assertTrue(probe.private_reports(root, os.getuid()))
            self.assertFalse(probe.private_reports(root, os.getuid() + 1))
            root.chmod(0o755)
            self.assertFalse(probe.private_reports(root, os.getuid()))

    def test_writable_checkout_cannot_prove_runtime_integrity(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            for relative in ("src/chat.ts", "node_modules/lock.yaml", "runtime/config"):
                file = root / relative
                file.parent.mkdir()
                file.touch()
                self.assertFalse(probe.protected_path(file), relative)

    def test_private_directory_owner_can_remove_disposable_marker(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            marker = root / "synthetic-consumed"
            with marker.open("x"):
                pass
            self.assertEqual(root.stat().st_mode & 0o777, 0o700)
            marker.unlink()
            self.assertFalse(marker.exists())

    def test_credential_rejects_writable_mount_and_unsafe_file_metadata(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            file = root / "fixture-credential"
            file.touch(mode=0o400)
            uid = os.getuid()
            self.assertFalse(probe.inspect_credential(file, uid))
            # Substitute only the mount flag to isolate real filesystem metadata checks.
            with patch.object(probe.os, "fstatvfs") as mount:
                mount.return_value.f_flag = os.ST_RDONLY
                self.assertTrue(probe.inspect_credential(file, uid))
                self.assertFalse(probe.inspect_credential(file, uid + 1))
                file.chmod(0o440)
                self.assertFalse(probe.inspect_credential(file, uid))
                file.chmod(0o400)
                alias = root / "hard-link"
                alias.hardlink_to(file)
                self.assertFalse(probe.inspect_credential(file, uid))
                symlink = root / "symbolic-link"
                symlink.symlink_to(file)
                self.assertFalse(probe.inspect_credential(symlink, uid))


if __name__ == "__main__":
    unittest.main()
