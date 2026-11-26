"""Runs the hooks in .githooks in a throwaway repo that holds this repo's lefthook.yml and .githooks, with pnpm and
cargo replaced by stubs that record how they were called. Needs lefthook on PATH. Run: python3 scripts/test-githooks.py"""
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).parent.parent
SDK = "pnpm --filter @card-margin/sdk lint"
SERVICE = "pnpm --filter @card-margin/service lint"
WEB = "pnpm --filter @card-margin/web lint"

STUBS = {
    "cargo": 'echo "cargo $*" >> "$STUB_LOG"\n[ -n "${CARGO_OUT:-}" ] && printf "%s\\n" "$CARGO_OUT"\nexit "${CARGO_EXIT:-0}"\n',
    "pnpm": 'echo "pnpm $*" >> "$STUB_LOG"\ncase "$*" in *"${PNPM_FAIL:-no such call}"*) exit 1 ;; esac\nexit 0\n',
}


class HookCase(unittest.TestCase):
    def setUp(self):
        self.repo = Path(tempfile.mkdtemp(prefix="githooks-test-"))
        self.addCleanup(shutil.rmtree, self.repo, ignore_errors=True)
        self.bin = self.repo / ".stubs"
        self.bin.mkdir()
        for name, body in STUBS.items():
            path = self.bin / name
            path.write_text("#!/usr/bin/env bash\n" + body)
            path.chmod(0o755)
        self.log = self.repo / ".stub-log"
        self.env = {
            **os.environ,
            "PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}",
            "STUB_LOG": str(self.log),
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_SYSTEM": os.devnull,
            "GIT_AUTHOR_NAME": "t",
            "GIT_AUTHOR_EMAIL": "t@example.com",
            "GIT_COMMITTER_NAME": "t",
            "GIT_COMMITTER_EMAIL": "t@example.com",
        }
        self.git("init", "-q", "-b", "main")
        shutil.copytree(ROOT / ".githooks", self.repo / ".githooks")
        shutil.copy(ROOT / "lefthook.yml", self.repo)
        self.write(".gitignore", ".stubs/\n.stub-log\n")
        self.git("add", "-A")
        self.git("commit", "-q", "--no-verify", "-m", "start")

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, env=self.env, check=True, capture_output=True, text=True).stdout.strip()

    def write(self, rel, text):
        path = self.repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def stage(self, rel, text="export const a = 1;\n"):
        self.write(rel, text)
        self.git("add", "--", rel)

    def run_hook(self, name, **env):
        return subprocess.run(
            [str(self.repo / ".githooks" / name)],
            cwd=self.repo, env={**self.env, **env}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )

    def calls(self):
        return sorted(self.log.read_text().splitlines()) if self.log.exists() else []


class PreCommit(HookCase):
    def test_without_lefthook_the_commit_is_refused_with_the_install_page(self):
        self.stage("docs/notes.md", "hello\n")
        result = self.run_hook("pre-commit", PATH=f"{self.bin}{os.pathsep}/usr/bin{os.pathsep}/bin")
        self.assertEqual(result.returncode, 1)
        self.assertIn("https://lefthook.dev/install", result.stdout)

    def test_other_files_run_no_checks(self):
        self.stage("docs/notes.md", "hello\n")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [])

    def test_a_web_change_checks_the_web_app_only(self):
        self.stage("apps/web/src/app/loan/[id]/page.tsx")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [WEB])

    def test_a_service_change_checks_the_service_and_the_web_app_that_imports_it(self):
        self.stage("apps/service/src/attestor.ts")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [SERVICE, WEB])

    def test_an_sdk_change_checks_every_package(self):
        self.stage("packages/sdk/src/pool.ts")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [SDK, SERVICE, WEB])

    def test_a_failing_package_blocks_the_commit(self):
        self.stage("apps/web/src/lib/money.ts")
        result = self.run_hook("pre-commit", PNPM_FAIL="@card-margin/web lint")
        self.assertEqual(result.returncode, 1)
        self.assertIn("web: Fix what is listed above, stage it, then commit again.", result.stdout)
        self.assertIn("pnpm install --frozen-lockfile", result.stdout)

    def test_unformatted_staged_rust_blocks_the_commit(self):
        self.stage("programs/card_margin/src/lib.rs", "fn a(){}\n")
        result = self.run_hook("pre-commit", CARGO_EXIT="1", CARGO_OUT=str(self.repo / "programs/card_margin/src/lib.rs"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("programs/card_margin/src/lib.rs", result.stdout)
        self.assertIn("cargo fmt --all", result.stdout)
        self.assertEqual(self.calls(), ["cargo fmt --all --check -- -l"])

    def test_another_sessions_unformatted_file_does_not_block(self):
        self.stage("programs/card_margin/src/lib.rs", "fn a() {}\n")
        self.write("programs/cc_stub/src/lib.rs", "fn b(){}\n")
        result = self.run_hook("pre-commit", CARGO_EXIT="1", CARGO_OUT=str(self.repo / "programs/cc_stub/src/lib.rs"))
        self.assertEqual(result.returncode, 0, result.stdout)


class PreMergeCommit(HookCase):
    LINT = "pnpm -r lint"
    TESTS = "pnpm --filter @card-margin/web --filter @card-margin/service test"

    def test_a_merge_runs_lint_and_the_tests(self):
        result = self.run_hook("pre-merge-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), sorted([self.LINT, self.TESTS]))

    def test_failing_tests_block_the_merge(self):
        result = self.run_hook("pre-merge-commit", PNPM_FAIL="service test")
        self.assertEqual(result.returncode, 1)
        self.assertIn("The merged tree fails its tests", result.stdout)

    def test_a_lint_failure_blocks_the_merge(self):
        result = self.run_hook("pre-merge-commit", PNPM_FAIL="-r lint")
        self.assertEqual(result.returncode, 1)
        self.assertIn("does not pass lint or the type check", result.stdout)


if __name__ == "__main__":
    unittest.main()
