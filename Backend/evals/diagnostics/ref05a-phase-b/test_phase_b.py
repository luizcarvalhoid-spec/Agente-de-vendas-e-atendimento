import json
import subprocess
import unittest
from unittest.mock import patch

from run_phase_b import journal_record, sudo_denied


class SudoPolicyTests(unittest.TestCase):
    name = "openrouter-canary"
    denial = "User openrouter-canary is not allowed to run sudo on diagnostic-fixture.\n"

    def result(self, code, output="", error=""):
        return subprocess.CompletedProcess([], code, output, error)

    def test_sudo_rs_can_return_zero_for_an_explicit_denial(self):
        self.assertTrue(sudo_denied(self.result(0, self.denial), self.name))
        self.assertTrue(sudo_denied(self.result(1, error=self.denial), self.name))

    def test_positive_different_user_and_inconclusive_results_are_never_denials(self):
        for item in (
            self.result(0, "User openrouter-canary may run ALL\n"),
            self.result(0, self.denial.replace(self.name, "other")),
            self.result(1, error="sudo: a password is required\n"),
            self.result(1),
            self.result(2, self.denial),
            self.result(0, self.denial + "Unexpected output\n"),
        ):
            with self.subTest(item=item):
                self.assertFalse(sudo_denied(item, self.name))


class JournalRecordTests(unittest.TestCase):
    def test_optional_credential_diagnostics_are_retained_beside_the_legacy_checks(self):
        legacy = {
            "scope": "system_diagnostic_only",
            "checks_passed": False,
            "checks": {"credential_mount": False},
        }
        diagnostics = {
            "descriptor_open": {"status": "failed", "error_code": "EACCES"},
            "descriptor_closed": {"status": "not_evaluated", "blocked_by": "descriptor_open"},
        }
        for payload in (legacy, {**legacy, "credential_diagnostics": diagnostics}):
            with self.subTest(structured="credential_diagnostics" in payload), patch(
                "run_phase_b.execute",
                return_value=subprocess.CompletedProcess([], 0, json.dumps(payload, sort_keys=True), ""),
            ):
                record = journal_record("a" * 32, "synthetic marker")
                self.assertEqual(record["baseline"]["checks"], {"credential_mount": False})
                self.assertEqual(record["baseline"].get("credential_diagnostics"), payload.get("credential_diagnostics"))
                self.assertFalse(record["fixture_in_journal"])


if __name__ == "__main__":
    unittest.main()
