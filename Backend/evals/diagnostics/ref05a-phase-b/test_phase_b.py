import subprocess
import unittest

from run_phase_b import sudo_denied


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


if __name__ == "__main__":
    unittest.main()
