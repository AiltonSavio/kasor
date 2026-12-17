"""Runs the hooks in .githooks in a throwaway repo that holds this repo's lefthook.yml and .githooks, with pnpm and
cargo replaced by stubs that record how they were called. Needs lefthook on PATH. Run: python3 scripts/test-githooks.py"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).parent.parent
SDK = "pnpm --filter @kasor/sdk lint"
SERVICE = "pnpm --filter @kasor/service lint"
WEB = "pnpm --filter @kasor/web lint"
CHECKOUT = "pnpm --filter @kasor/checkout lint"
DEMO = "pnpm --filter @kasor/checkout-demo lint"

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
        # A git hook runs with GIT_DIR and GIT_INDEX_FILE set to the repository it guards. Run from inside one,
        # these tests would otherwise commit to that repository and mark it bare instead of using their own.
        inherited = {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}
        self.env = {
            **inherited,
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
        (self.repo / "scripts").mkdir()
        shutil.copy(ROOT / "scripts" / "check-doc-links.py", self.repo / "scripts")
        self.write(".gitignore", ".stubs/\n.stub-log\n")
        self.write("apps/web/src/lib/old.ts", "export const old = 1;\n")
        self.write("README.md", "start\n")
        self.git("add", "-A")
        self.git("commit", "-q", "--no-verify", "-m", "start")
        self.base = self.git("rev-parse", "HEAD")

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, env=self.env, check=True, capture_output=True, text=True).stdout.strip()

    def write(self, rel, text):
        path = self.repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def stage(self, rel, text="export const a = 1;\n"):
        self.write(rel, text)
        self.git("add", "--", rel)

    def run_git(self, *args, **env):
        return subprocess.run(
            ["git", "-c", "core.hooksPath=.githooks", *args],
            cwd=self.repo, env={**self.env, **env}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )

    def run_hook(self, name, **env):
        return subprocess.run(
            [str(self.repo / ".githooks" / name)],
            cwd=self.repo, env={**self.env, **env}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )

    def calls(self):
        return sorted(self.log.read_text().splitlines()) if self.log.exists() else []


class Isolation(HookCase):
    def test_git_settings_of_a_surrounding_hook_do_not_reach_the_test_repository(self):
        self.assertEqual([name for name in self.env if name.startswith("GIT_") and "CONFIG" not in name and "AUTHOR" not in name and "COMMITTER" not in name], [])
        self.assertEqual(Path(self.git("rev-parse", "--show-toplevel")).resolve(), self.repo.resolve())


class CommitMessage(HookCase):
    def commit(self, message):
        self.stage("docs/notes.md", f"{message}\n")
        return self.run_git("commit", "-m", message)

    def test_a_ticket_number_refuses_the_commit(self):
        result = self.commit("Fix the fee (ticket 12)")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("must not be published", result.stdout)
        self.assertEqual(self.git("rev-parse", "HEAD"), self.base)

    def test_a_model_name_or_trailer_refuses_the_commit(self):
        for message in ("Fixes from the Opus review", "Fix the fee\n\nCo-Authored-By: Someone <noreply@anthropic.com>"):
            result = self.commit(message)
            self.assertEqual(result.returncode, 1, message)

    def test_what_the_publication_scan_refuses_refuses_the_commit(self):
        # Split so this public file holds none of them whole: the scan reads file contents too.
        for message in (
            "Lend against compressed Cards\n\nADR 0014 records the decision and the cross-lab review.",
            "Read the notes in /" + "home/someone/notes",
            "Keep ~/work/kasor tidy",
            "Say it in AGENTS" + ".md",
            "Pay 3eoiZ9gED6v3BR9qczoZGRmk8t7TQdfbLeRysFJrmuHo first",
            "Ask x@" + "gmail.com",
            "Fix the fee\n\nCo-authored-by: Someone <someone@example.com>",
        ):
            result = self.commit(message)
            self.assertEqual(result.returncode, 1, message)
            self.assertIn("must not be published", result.stdout)
            self.assertEqual(self.git("rev-parse", "HEAD"), self.base)

    def test_a_commit_hash_passes(self):
        result = self.commit("Undo 16644360e125ad3deab88f2fb078f35cbdd69e01: the Draw keeps its Card account")
        self.assertEqual(result.returncode, 0, result.stdout)

    def test_private_words_come_from_the_file_git_config_names(self):
        words = self.repo.parent / f"{self.repo.name}-words.txt"
        words.write_text("built-on-[a-z]+\n")
        self.addCleanup(words.unlink)
        self.assertEqual(self.commit("Measured built-on-somebox").returncode, 0)
        self.git("config", "kasor.privateMessageWords", str(words))
        result = self.commit("Measured again built-on-otherbox")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("must not be published", result.stdout)
        self.git("config", "kasor.privateMessageWords", str(words) + ".missing")
        result = self.commit("Anything at all")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("cannot be read", result.stdout)

    def test_the_product_word_ticket_passes(self):
        result = self.commit("Trade ticket: the Deadline sits on the Repay by tile")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertNotEqual(self.git("rev-parse", "HEAD"), self.base)


class StagedSecrets(HookCase):
    """The secret scan lives outside the repo with the push scan's reviewed list; git config names it. Here a stand-in
    scanner refuses any staged line holding NOT_PUBLISHABLE."""

    def scanner(self):
        path = self.repo.parent / f"{self.repo.name}-scan.py"
        path.write_text(
            "import subprocess, sys\n"
            "diff = subprocess.run(['git', '-C', sys.argv[1], 'diff', '--cached'], capture_output=True, text=True).stdout\n"
            "hit = [l for l in diff.splitlines() if l.startswith('+') and 'NOT_PUBLISHABLE' in l]\n"
            "print(*hit, sep='\\n')\n"
            "sys.exit(1 if hit else 0)\n"
        )
        self.addCleanup(path.unlink)
        return path

    def test_without_a_scanner_named_nothing_is_scanned(self):
        self.stage("apps/web/test/a.test.ts", 'const NOT_PUBLISHABLE = 1;\n')
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)

    def test_a_match_the_named_scanner_refuses_refuses_the_commit_with_the_fix(self):
        self.git("config", "kasor.stagedSecretScan", str(self.scanner()))
        self.stage("docs/notes.md", "NOT_PUBLISHABLE\n")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("_WALLET", result.stdout)
        self.stage("docs/notes.md", "fine\n")
        self.assertEqual(self.run_hook("pre-commit").returncode, 0)

    def test_a_scanner_that_cannot_be_read_refuses_the_commit(self):
        self.git("config", "kasor.stagedSecretScan", str(self.repo.parent / "missing-scan.py"))
        self.stage("docs/notes.md", "fine\n")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("cannot be read", result.stdout)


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

    def test_a_markdown_link_to_a_missing_path_refuses_the_commit(self):
        self.stage("docs/notes.md", "see [the plan](missing.md)\n")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("docs/notes.md: missing.md", result.stdout)

    def test_a_markdown_link_to_a_tracked_path_passes(self):
        self.stage("docs/notes.md", "see [the start](../README.md)\n")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)

    def test_a_web_change_checks_the_web_app_only(self):
        self.stage("apps/web/src/app/loan/[id]/page.tsx")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [WEB])

    def test_a_web_script_checks_the_web_app_only(self):
        self.stage("apps/web/scripts/check-page.mjs")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [WEB])
        lint = json.loads((ROOT / "apps/web/package.json").read_text())["scripts"]["lint"]
        self.assertIn("biome check .", lint.split(" && "))
        self.assertIn("tsc --noEmit --incremental false", lint.split(" && "))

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

    def test_a_checkout_package_change_checks_it_and_the_apps_that_import_it(self):
        self.stage("packages/checkout/src/protocol.ts")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(sorted(self.calls()), sorted([CHECKOUT, DEMO, WEB]))

    def test_a_demo_app_change_checks_only_the_demo(self):
        self.stage("apps/checkout-demo/src/main.ts")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [DEMO])

    def test_deleting_a_file_checks_its_package(self):
        self.git("rm", "-q", "apps/web/src/lib/old.ts")
        result = self.run_hook("pre-commit")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [WEB])

    def test_git_commit_runs_the_hook_and_a_refused_commit_is_not_made(self):
        self.stage("apps/web/src/lib/money.ts")
        result = self.run_git("commit", "-m", "lint fails", PNPM_FAIL="@kasor/web lint")
        self.assertEqual(result.returncode, 1)
        self.assertEqual(self.git("rev-parse", "HEAD"), self.base)

    def test_a_failing_package_blocks_the_commit(self):
        self.stage("apps/web/src/lib/money.ts")
        result = self.run_hook("pre-commit", PNPM_FAIL="@kasor/web lint")
        self.assertEqual(result.returncode, 1)
        self.assertIn("web: Fix what is listed above, stage it, then commit again.", result.stdout)
        self.assertIn("pnpm install --frozen-lockfile", result.stdout)

    def test_unformatted_staged_rust_blocks_the_commit(self):
        self.stage("programs/kasor/src/lib.rs", "fn a(){}\n")
        result = self.run_hook("pre-commit", CARGO_EXIT="1", CARGO_OUT=str(self.repo / "programs/kasor/src/lib.rs"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("programs/kasor/src/lib.rs", result.stdout)
        self.assertIn("cargo fmt --all", result.stdout)
        self.assertEqual(self.calls(), ["cargo fmt --all --check -- -l"])

    def test_another_sessions_unformatted_file_does_not_block(self):
        self.stage("programs/kasor/src/lib.rs", "fn a() {}\n")
        self.write("programs/cc_stub/src/lib.rs", "fn b(){}\n")
        result = self.run_hook("pre-commit", CARGO_EXIT="1", CARGO_OUT=str(self.repo / "programs/cc_stub/src/lib.rs"))
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), ["cargo fmt --all --check -- -l"])

    def test_a_staged_file_that_does_not_parse_blocks_the_commit(self):
        self.stage("programs/kasor/src/lib.rs", "fn a( {\n")
        out = f"error: this file contains an unclosed delimiter\n --> {self.repo}/programs/kasor/src/lib.rs:1:7"
        result = self.run_hook("pre-commit", CARGO_EXIT="1", CARGO_OUT=out)
        self.assertEqual(result.returncode, 1)
        self.assertIn("  programs/kasor/src/lib.rs", result.stdout)

    def test_a_format_check_that_cannot_run_blocks_the_commit(self):
        self.stage("programs/kasor/src/lib.rs", "fn a() {}\n")
        result = self.run_hook("pre-commit", CARGO_EXIT="101", CARGO_OUT="error: toolchain is not installed")
        self.assertEqual(result.returncode, 1)
        self.assertIn("could not run", result.stdout)


class Merge(HookCase):
    @staticmethod
    def lint(*packages):
        return "pnpm " + " ".join(f"--filter @kasor/{p}" for p in packages) + " lint"

    @staticmethod
    def tests(*packages):
        return "pnpm " + " ".join(f"--filter @kasor/{p}" for p in packages) + " test"

    @staticmethod
    def related(*files):
        return "pnpm --filter @kasor/web exec vitest related --run " + " ".join(files)

    ALL_LINT = "pnpm -r lint"
    ALL_TESTS = "pnpm --filter @kasor/web --filter @kasor/service --filter @kasor/checkout --filter @kasor/checkout-demo test"

    def branch(self, name, rel, text):
        self.git("switch", "-q", "-c", name, self.base)
        self.write(rel, text)
        self.git("add", "-A")
        self.git("commit", "-q", "--no-verify", "-m", name)
        self.git("switch", "-q", "main")

    def branch_from_head(self, name, rel, text):
        self.git("switch", "-q", "-c", name)
        self.write(rel, text)
        self.git("add", "-A")
        self.git("commit", "-q", "--no-verify", "-m", name)
        self.git("switch", "-q", "main")

    def merge(self, rel, **env):
        self.branch("work", rel, "export const a = 1;\n")
        return self.run_git("merge", "--no-ff", "-m", "merge work", "work", **env)

    def test_a_web_merge_checks_the_web_app_only(self):
        result = self.merge("apps/web/src/lib/money.ts")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), sorted([self.lint("web"), self.related("src/lib/money.ts")]))

    def test_a_change_to_how_the_web_app_is_built_or_tested_runs_its_whole_suite(self):
        for rel in ("apps/web/package.json", "apps/web/vitest.config.ts", "apps/web/tsconfig.json"):
            with self.subTest(rel):
                self.setUp()
                result = self.merge(rel)
                self.assertEqual(result.returncode, 0, result.stdout)
                self.assertEqual(self.calls(), sorted([self.lint("web"), self.tests("web")]))

    def test_a_deploy_script_merge_runs_the_deploy_tests_and_no_package_check(self):
        self.write("scripts/deploy/test_a.py", "import sys\nsys.exit(0)\n")
        self.git("add", "-A")
        self.git("commit", "-q", "--no-verify", "-m", "deploy test")
        self.branch_from_head("work", "scripts/deploy/publish.sh", "echo\n")
        result = self.run_git("merge", "--no-ff", "-m", "merge work", "work")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [])
        self.git("reset", "-q", "--hard", "HEAD^")
        self.write("scripts/deploy/test_a.py", "import sys\nsys.exit(1)\n")
        self.git("commit", "-q", "--no-verify", "-am", "failing deploy test")
        result = self.run_git("merge", "--no-ff", "-m", "merge work", "work")
        self.assertEqual(result.returncode, 1)
        self.assertIn("scripts/deploy/test_a.py fails", result.stdout)

    def test_a_service_merge_checks_the_service_and_the_web_app_that_imports_it(self):
        result = self.merge("apps/service/src/bot.ts")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), sorted([self.lint("web", "service"), self.tests("service"),
                                               self.related("../../apps/service/src/bot.ts")]))

    def test_a_checkout_package_merge_checks_it_and_the_apps_that_import_it(self):
        result = self.merge("packages/checkout/src/index.ts")
        self.assertEqual(result.returncode, 0, result.stdout)
        packages = ("web", "checkout", "checkout-demo")
        self.assertEqual(self.calls(), sorted([self.lint(*packages), self.tests("checkout", "checkout-demo"),
                                               self.related("../../packages/checkout/src/index.ts")]))

    def test_a_demo_app_merge_checks_only_the_demo(self):
        result = self.merge("apps/checkout-demo/src/main.ts")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), sorted([self.lint("checkout-demo"), self.tests("checkout-demo")]))

    def test_an_sdk_merge_checks_every_package(self):
        result = self.merge("packages/sdk/src/exit.ts")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), sorted([self.ALL_LINT, self.ALL_TESTS]))

    def test_a_program_merge_checks_every_package(self):
        result = self.merge("programs/kasor/src/lib.rs")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), sorted([self.ALL_LINT, self.ALL_TESTS]))

    def test_a_merge_of_a_file_no_rule_names_checks_every_package(self):
        result = self.merge("pnpm-lock.yaml")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), sorted([self.ALL_LINT, self.ALL_TESTS]))

    def test_a_merge_of_documents_and_pictures_runs_no_package_check(self):
        self.git("switch", "-q", "-c", "work", self.base)
        self.write("README.md", "new words\n")
        self.write("docs/images/banner.png", "picture\n")
        self.write("docs/adr/0001-a-decision.md", "decided\n")
        self.git("add", "-A")
        self.git("commit", "-q", "--no-verify", "-m", "work")
        self.git("switch", "-q", "main")
        result = self.run_git("merge", "--no-ff", "-m", "merge work", "work")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), [])
        self.assertIn("no package", result.stdout)

    def test_a_document_merged_with_code_still_checks_the_code(self):
        self.git("switch", "-q", "-c", "work", self.base)
        self.write("README.md", "new words\n")
        self.write("apps/web/src/lib/money.ts", "export const a = 1;\n")
        self.git("add", "-A")
        self.git("commit", "-q", "--no-verify", "-m", "work")
        self.git("switch", "-q", "main")
        result = self.run_git("merge", "--no-ff", "-m", "merge work", "work")
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.calls(), sorted([self.lint("web"), self.related("src/lib/money.ts")]))

    def test_a_document_merge_with_a_broken_link_is_refused(self):
        self.branch("work", "README.md", "[gone](docs/missing.md)\n")
        result = self.run_git("merge", "--no-ff", "-m", "merge work", "work")
        self.assertEqual(result.returncode, 1)
        self.assertIn("docs/missing.md", result.stdout)
        self.assertEqual(self.git("rev-parse", "HEAD"), self.base)

    def test_failing_tests_block_the_merge(self):
        result = self.merge("apps/web/src/lib/money.ts", PNPM_FAIL="vitest related")
        self.assertEqual(result.returncode, 1)
        self.assertIn("the merged tree fails its tests", result.stdout)
        self.assertEqual(self.git("rev-parse", "HEAD"), self.base)

    def test_a_lint_failure_blocks_the_merge_before_the_tests_run(self):
        result = self.merge("apps/web/src/lib/money.ts", PNPM_FAIL="web lint")
        self.assertEqual(result.returncode, 1)
        self.assertIn("does not pass lint or the type check", result.stdout)
        self.assertEqual(self.calls(), [self.lint("web")])

    def test_a_file_beside_the_merge_blocks_it(self):
        self.branch("work", "apps/web/src/lib/money.ts", "export const a = 1;\n")
        self.write("apps/web/src/lib/not-committed.ts", "export const b = 2;\n")
        result = self.run_git("merge", "--no-ff", "-m", "merge work", "work")
        self.assertEqual(result.returncode, 1)
        self.assertIn("apps/web/src/lib/not-committed.ts", result.stdout)
        self.assertEqual(self.calls(), [])

    def test_a_merge_with_conflicts_runs_the_same_checks_when_it_is_committed(self):
        self.branch("work", "apps/web/src/lib/old.ts", "export const old = 3;\n")
        self.write("apps/web/src/lib/old.ts", "export const old = 2;\n")
        self.git("commit", "-q", "--no-verify", "-am", "ours")
        self.assertEqual(self.run_git("merge", "--no-ff", "work").returncode, 1)
        self.write("apps/web/src/lib/old.ts", "export const old = 4;\n")
        self.git("add", "apps/web/src/lib/old.ts")
        result = self.run_git("commit", "--no-edit", PNPM_FAIL="vitest related")
        self.assertEqual(result.returncode, 1)
        self.assertIn("the merged tree fails its tests", result.stdout)
        self.assertEqual(self.calls(), sorted([self.lint("web"), self.related("src/lib/old.ts")]))


class Prepare(HookCase):
    """`pnpm install` runs the root package's prepare script in every new worktree."""

    def prepare(self):
        script = json.loads((ROOT / "package.json").read_text())["scripts"]["prepare"]
        subprocess.run(["sh", "-c", script], cwd=self.repo, env=self.env, check=True)
        return self.git("config", "--get", "core.hooksPath")

    def test_points_a_fresh_clone_at_the_repo_hooks(self):
        self.assertEqual(self.prepare(), ".githooks")

    def test_keeps_a_hooks_path_already_set(self):
        self.git("config", "core.hooksPath", "/elsewhere/hooks")
        self.assertEqual(self.prepare(), "/elsewhere/hooks")


if __name__ == "__main__":
    unittest.main()
