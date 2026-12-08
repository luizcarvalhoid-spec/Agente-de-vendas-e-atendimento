import configparser
import errno
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from types import SimpleNamespace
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
        self.assertTrue(all(check["status"] == "not_evaluated"
                            for check in record["credential_diagnostics"].values()))

    def test_cgroup_requires_exact_manager_attestation_under_system_slice(self):
        direct = "/system.slice/openrouter-canary.service"
        nested = "/system.slice/diagnostic.slice/openrouter-canary.service"
        for path in (direct, nested):
            self.assertTrue(probe.matches_system_cgroup(f"0::{path}\n", path))
        for path in ("/", "/user.slice/openrouter-canary.service",
                     direct + "/other.service", "/system.slice/sibling.service",
                     "/system.slice/../openrouter-canary.service"):
            self.assertFalse(probe.matches_system_cgroup(f"0::{path}\n", path))
        self.assertFalse(probe.matches_system_cgroup(f"0::{direct}\n", nested))
        self.assertFalse(probe.matches_system_cgroup(f"0::{direct}\n1:cpu:/other\n", direct))

    def test_effective_permitted_ambient_and_bounding_capabilities_each_block(self):
        status = dict.fromkeys(("CapEff", "CapPrm", "CapAmb", "CapBnd"), "0000")
        self.assertTrue(probe.has_zero_capabilities(status))
        for field in status:
            with self.subTest(field=field):
                self.assertFalse(probe.has_zero_capabilities({**status, field: "0001"}))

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
                self.assertFalse(probe.protected_path(file, root), relative)

    def test_writable_ancestor_blocks_even_if_files_and_direct_parents_are_read_only(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            parent = root / "release" / "Backend"
            parent.mkdir(parents=True)
            file = parent / "pnpm-lock.yaml"
            file.touch()
            with patch.object(probe.os, "statvfs") as statvfs:
                statvfs.return_value.f_flag = os.ST_RDONLY
                with patch.object(probe.os, "access", side_effect=lambda path, _: path == root / "release"):
                    self.assertFalse(probe.protected_path(file, root))
                with patch.object(probe.os, "access", return_value=False):
                    self.assertTrue(probe.protected_path(file, root))

    def test_private_directory_owner_can_remove_disposable_marker(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            marker = root / "synthetic-consumed"
            with marker.open("x"):
                pass
            self.assertEqual(root.stat().st_mode & 0o777, 0o700)
            marker.unlink()
            self.assertFalse(marker.exists())


class CredentialDiagnosticsTests(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.directory = Path(fixture.name) / "credentials"
        self.directory.mkdir()
        self.path = self.directory / "fixture"
        self.path.write_bytes(b"public synthetic fixture data")
        self.path.chmod(0o400)
        self.directory.chmod(0o500)
        self.addCleanup(self.directory.chmod, 0o700)
        self.uid = os.geteuid()

    def diagnose(self, *, expected_uid=None, readonly=True):
        if not readonly:
            return probe.inspect_credential(self.path, self.uid if expected_uid is None else expected_uid,
                                            str(self.directory))
        # Standalone fixtures cannot remount a filesystem. The transient-unit
        # integration also exercises this flag on an actual read-only mount.
        with patch.object(probe.os, "fstatvfs", return_value=SimpleNamespace(f_flag=os.ST_RDONLY)):
            return probe.inspect_credential(self.path, self.uid if expected_uid is None else expected_uid,
                                            str(self.directory))

    def assert_only_failure(self, records, check):
        self.assertEqual({key for key, item in records.items() if item["status"] != "passed"}, {check})
        self.assertEqual(records[check]["status"], "failed")

    def test_success_opens_no_content_and_closes_the_descriptor(self):
        with patch.object(probe.os, "open", wraps=os.open) as opened, \
                patch.object(probe.os, "close", wraps=os.close) as closed, \
                patch.object(probe.os, "read") as read:
            records = self.diagnose()
        self.assertEqual(set(records), set(probe.CREDENTIAL_CHECKS))
        self.assertTrue(all(item == {"status": "passed"} for item in records.values()))
        opened.assert_called_once_with(self.path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        closed.assert_called_once()
        read.assert_not_called()
        self.assertNotIn(str(self.path), json.dumps(records))

    def test_missing_or_wrong_directory_environment_never_probes_an_untrusted_path(self):
        for supplied, cause in (
            (None, "directory_env_present"),
            ("/arbitrary-private-location", "directory_env_matches"),
        ):
            with self.subTest(cause=cause), patch.object(Path, "stat") as stat_path, \
                    patch.object(probe.os, "open") as opened:
                records = probe.inspect_credential(self.path, self.uid, supplied)
                self.assertEqual(records[cause], {"status": "failed"})
                self.assertEqual(records["file_exists"], {"status": "not_evaluated", "blocked_by": cause})
                stat_path.assert_not_called()
                opened.assert_not_called()
                self.assertNotIn("/arbitrary-private-location", json.dumps(records))

    def test_missing_directory(self):
        path = self.directory / "missing" / "credential"
        records = probe.inspect_credential(path, self.uid, str(path.parent))
        self.assertEqual(records["directory_exists"], {"status": "failed", "error_code": "ENOENT"})
        self.assertEqual(records["file_exists"]["blocked_by"], "directory_exists")

    def test_missing_file(self):
        path = self.directory / "missing"
        records = probe.inspect_credential(path, self.uid, str(self.directory))
        self.assertEqual(records["file_exists"], {"status": "failed", "error_code": "ENOENT"})
        self.assertEqual(records["descriptor_open"]["blocked_by"], "file_exists")
        self.assertEqual(records["directory_not_writable"]["status"], "passed")

    def test_symlink_has_no_descriptor(self):
        self.directory.chmod(0o700)
        link = self.directory / "alias"
        link.symlink_to(self.path)
        self.directory.chmod(0o500)
        with patch.object(probe.os, "open") as opened:
            records = probe.inspect_credential(link, self.uid, str(self.directory))
        opened.assert_not_called()
        self.assertEqual(records["file_not_symbolic"]["status"], "failed")
        self.assertEqual(records["canonical_path"]["status"], "failed")
        self.assertEqual(records["file_owner_matches"]["blocked_by"], "file_not_symbolic")

    def test_symlinked_parent_has_noncanonical_file_even_without_a_file_symlink(self):
        alias = self.directory.parent / "alias-directory"
        alias.symlink_to(self.directory)
        with patch.object(probe.os, "open") as opened:
            records = probe.inspect_credential(alias / self.path.name, self.uid, str(alias))
        self.assertEqual(records["directory_exists"]["status"], "passed")
        self.assertEqual(records["file_not_symbolic"]["status"], "passed")
        self.assertEqual(records["canonical_path"]["status"], "failed")
        self.assertEqual(records["descriptor_open"]["blocked_by"], "canonical_path")
        opened.assert_not_called()

    def test_nonregular_file_is_not_opened(self):
        self.directory.chmod(0o700)
        fifo = self.directory / "fifo"
        os.mkfifo(fifo, 0o400)
        self.directory.chmod(0o500)
        with patch.object(probe.os, "open") as opened:
            records = probe.inspect_credential(fifo, self.uid, str(self.directory))
        opened.assert_not_called()
        self.assertEqual(records["file_regular"]["status"], "failed")
        self.assertEqual(records["descriptor_open"]["blocked_by"], "file_regular")

    def test_wrong_owner_preserves_other_descriptor_properties(self):
        self.assert_only_failure(self.diagnose(expected_uid=self.uid + 1), "file_owner_matches")

    def test_group_read_permission_is_rejected(self):
        self.path.chmod(0o440)
        self.assert_only_failure(self.diagnose(), "file_restricted_mode")

    def test_additional_hard_link(self):
        self.directory.chmod(0o700)
        (self.directory / "alias").hardlink_to(self.path)
        self.directory.chmod(0o500)
        self.assert_only_failure(self.diagnose(), "file_one_link")

    def test_minimum_size_and_maximum_size_are_inclusive(self):
        for size in (25, 26, 256, 257):
            with self.subTest(size=size):
                self.path.chmod(0o600)
                self.path.write_bytes(b"X" * size)
                self.path.chmod(0o400)
                records = self.diagnose()
                if size in (25, 257):
                    self.assert_only_failure(records, "file_size_in_range")
                else:
                    self.assertTrue(all(item["status"] == "passed" for item in records.values()))

    def test_open_errors_do_not_mask_independent_metadata_or_leak_paths(self):
        for code in (errno.EACCES, errno.ENOENT):
            with self.subTest(code=code), patch.object(
                probe.os, "open", side_effect=OSError(code, "private error", "/private/path")
            ), patch.object(probe.os, "close") as close:
                records = self.diagnose()
                self.assertEqual(records["descriptor_open"], {"status": "failed", "error_code": errno.errorcode[code]})
                for key in ("descriptor_metadata", "mount_read_only", "descriptor_closed"):
                    self.assertEqual(records[key], {"status": "not_evaluated", "blocked_by": "descriptor_open"})
                self.assertEqual(records["file_owner_matches"]["status"], "passed")
                self.assertNotIn("private", json.dumps(records))
                close.assert_not_called()

    def test_canonicalization_error_keeps_lstat_evidence_without_opening(self):
        with patch.object(Path, "resolve", side_effect=OSError(errno.ELOOP, "/secret/path")), \
                patch.object(probe.os, "open") as opened:
            records = self.diagnose()
        self.assertEqual(records["canonical_path"], {"status": "failed", "error_code": "ELOOP"})
        self.assertEqual(records["descriptor_open"]["blocked_by"], "canonical_path")
        self.assertEqual(records["file_regular"]["status"], "passed")
        opened.assert_not_called()

    def test_writable_mount_is_rejected_independently(self):
        self.assert_only_failure(self.diagnose(readonly=False), "mount_read_only")

    def test_writable_parent_stops_open_but_does_not_mask_file_metadata(self):
        self.directory.chmod(0o700)
        records = self.diagnose()
        self.assertEqual(records["directory_not_writable"], {"status": "failed"})
        self.assertEqual(records["file_restricted_mode"]["status"], "passed")
        self.assertEqual(records["descriptor_open"]["blocked_by"], "directory_not_writable")

    def test_unexpected_access_error_is_not_proof_of_read_only_directory(self):
        def access(path, mode):
            if mode == os.W_OK:
                raise OSError(errno.EIO, "private details")
        with patch.object(probe, "check_directory_access", side_effect=access):
            records = self.diagnose()
        self.assertEqual(records["directory_not_writable"], {"status": "failed", "error_code": "EIO"})
        self.assertEqual(records["descriptor_open"]["blocked_by"], "directory_not_writable")

    def test_blocked_traversal_marks_file_checks_as_not_evaluated(self):
        self.directory.chmod(0o400)
        records = self.diagnose()
        self.assertEqual(records["directory_traversable"], {"status": "failed", "error_code": "EACCES"})
        self.assertEqual(records["file_exists"]["blocked_by"], "directory_traversable")

    def test_metadata_and_mount_errors_are_sanitized_and_the_descriptor_closes(self):
        for operation, field in (("fstat", "descriptor_metadata"), ("fstatvfs", "mount_read_only")):
            with self.subTest(operation=operation), patch.object(
                probe.os, operation, side_effect=OSError(errno.EIO, "private details")
            ), patch.object(probe.os, "close", wraps=os.close) as closed:
                if operation == "fstatvfs":
                    # Exercise the failure instead of replacing it with the successful fixture flag.
                    records = self.diagnose(readonly=False)
                else:
                    records = self.diagnose()
                self.assert_only_failure(records, field)
                self.assertEqual(records[field]["error_code"], "EIO")
                self.assertEqual(records["descriptor_closed"]["status"], "passed")
                closed.assert_called_once()

    def test_close_error_is_not_a_success_and_is_not_retried(self):
        real_close = os.close
        def close_and_report_error(fd):
            real_close(fd)
            raise OSError(errno.EIO, "private details")
        with patch.object(probe.os, "close", side_effect=close_and_report_error) as close:
            records = self.diagnose()
        self.assert_only_failure(records, "descriptor_closed")
        self.assertEqual(records["descriptor_closed"]["error_code"], "EIO")
        close.assert_called_once()

    def test_main_keeps_lifecycle_blocked_when_only_credential_evidence_is_incomplete(self):
        root = self.directory.parent
        fixture = root / "fixtures" / "phase-b-mode"
        fixture.parent.mkdir()
        fixture.write_text("normal")
        proc_status = "NoNewPrivs:1\nCapEff:0\nCapPrm:0\nCapAmb:0\nCapBnd:0\n"
        account = SimpleNamespace(pw_uid=self.uid, pw_gid=os.getegid())
        output = io.StringIO()
        with patch.object(probe, "ROOT", root), patch.object(probe, "CREDENTIAL", self.path), \
                patch.object(probe.pwd, "getpwnam", return_value=account), \
                patch.object(probe.os, "getgroups", return_value=[]), \
                patch.object(probe, "read_check", return_value=True), \
                patch.object(probe.os, "access", return_value=False), \
                patch.object(Path, "read_text", return_value=proc_status), \
                patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(self.directory)}, clear=True), \
                patch.object(probe.os, "open", side_effect=OSError(errno.ENOENT, "private detail")), \
                patch.object(probe.runpy, "run_path") as lifecycle, redirect_stdout(output):
            self.assertEqual(probe.main(), 1)
        lifecycle.assert_not_called()
        result = json.loads(output.getvalue())
        self.assertEqual(result["scope"], "system_diagnostic_only")
        self.assertFalse(result["checks_passed"])
        self.assertEqual({key for key, value in result["checks"].items() if not value}, {"credential_mount"})
        self.assertEqual(result["credential_diagnostics"]["descriptor_open"]["error_code"], "ENOENT")
        self.assertEqual(result["credential_diagnostics"]["mount_read_only"]["status"], "not_evaluated")
        self.assertNotIn("private detail", output.getvalue())


if __name__ == "__main__":
    unittest.main()
