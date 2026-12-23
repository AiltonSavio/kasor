"""Runs scripts/build.sh, scripts/size.sh, scripts/test.sh and scripts/program-key.sh in a throwaway copy of the repo's layout, with cargo,
anchor, pnpm and rustc replaced by stubs that log their calls and write fake build outputs. Run: python3 scripts/test-build-reuse.py"""
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).parent.parent
SCRIPTS = ("build.sh", "size.sh", "test.sh", "program-key.sh")

# A fake build: each .so holds the hash of its program's sources plus the build's sequence number, so two builds of the
# same sources differ (a reused build is recognisable) and an edit shows in the output.
STUBS = {
    "cargo": r"""
echo "cargo $*" >> "$STUB_LOG"
# Like the real one, it names the platform tools' rustc only once a build has downloaded them.
if [ "$1 $2" = "build-sbf --version" ]; then
  echo "solana-cargo-build-sbf ${SBF_VERSION:-2.3.11}"
  echo "platform-tools v1.48"
  [ -f "$STUB_COUNT" ] && echo "rustc 1.84.1"
  exit 0
fi
if [ "$1" = test ]; then exit 0; fi
manifest="" out=""
while [ $# -gt 0 ]; do
  case "$1" in --manifest-path) manifest=$2; shift ;; --sbf-out-dir) out=$2; shift ;; esac
  shift
done
n=$(( $(cat "$STUB_COUNT" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$STUB_COUNT"
mkdir -p "$out"
name=$(basename "$(dirname "$manifest")")
{ find "$(dirname "$manifest")/src" -type f | sort | xargs cat | sha256sum; echo "build $n"; } > "$out/$name.so"
""",
    "anchor": r"""
echo "anchor $*" >> "$STUB_LOG"
if [ "$1" = "--version" ]; then echo "anchor-cli ${ANCHOR_STUB_VERSION:-0.31.1}"; exit 0; fi
out=""
while [ $# -gt 0 ]; do [ "$1" = --out ] && out=$2; shift; done
echo '{"idl": true}' > "$out"
""",
    "rustc": 'if [ "${1:-}" = +nightly ]; then echo "rustc ${NIGHTLY:-1.99.0-nightly}"; else echo "rustc 1.97.1 (stub)"; fi\n',
    "rustup": 'echo "1.97.1-x86_64-unknown-linux-gnu (default)"\n[ -n "${HAS_NIGHTLY:-}" ] && echo "nightly-x86_64-unknown-linux-gnu"\nexit 0\n',
    "pnpm": 'echo "pnpm $*" >> "$STUB_LOG"\n',
    "readelf": 'echo "  Flags:                             0x3"\n',
}


# Every program build.sh builds.
PROGRAMS = ("kasor", "cc_stub", "cpi_relay", "kasor_rooms", "vrf_stub")


class BuildCase(unittest.TestCase):
    def setUp(self):
        self.repo = Path(tempfile.mkdtemp(prefix="build-reuse-test-"))
        self.addCleanup(shutil.rmtree, self.repo, ignore_errors=True)
        home = self.repo / ".home"
        (home / ".cargo").mkdir(parents=True)
        stubs = self.repo / ".stubs"
        stubs.mkdir()
        for name, body in STUBS.items():
            path = stubs / name
            path.write_text("#!/usr/bin/env bash\nset -euo pipefail\n" + body)
            path.chmod(0o755)
        (self.repo / "scripts").mkdir()
        for name in SCRIPTS:
            shutil.copy(ROOT / "scripts" / name, self.repo / "scripts" / name)
        fetch = self.repo / "scripts/fetch-cc-buyback.py"
        fetch.write_text('#!/usr/bin/env bash\necho "fetch-cc-buyback" >> "$STUB_LOG"\n')
        fetch.chmod(0o755)
        for program in PROGRAMS:
            self.write(f"programs/{program}/Cargo.toml", f'[package]\nname = "{program}"\n')
            self.write(f"programs/{program}/src/lib.rs", f"// {program}\n")
        self.write("programs/kasor/tests/draw.rs", "#[test] fn draw() {}\n")
        for name in ("Cargo.toml", "Cargo.lock", "Anchor.toml"):
            self.write(name, f"# {name}\n")
        self.write("packages/sdk/src/index.ts", "export {};\n")
        self.write("packages/sdk/idl/kasor.json", '{"idl": true}\n')
        self.log = self.repo / ".stub-log"
        self.env = {
            "PATH": f"{stubs}{os.pathsep}{os.environ['PATH']}",
            "HOME": str(home),
            "STUB_LOG": str(self.log),
            "STUB_COUNT": str(self.repo / ".stub-count"),
        }

    def write(self, path, text):
        target = self.repo / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)

    def run_script(self, *args, **env):
        self.log.write_text("")
        result = subprocess.run(
            [str(self.repo / "scripts" / args[0]), *args[1:]],
            cwd=self.repo,
            env={**self.env, **env},
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def sbf_builds(self):
        return [line for line in self.log.read_text().splitlines() if line.startswith("cargo build-sbf --tools")]

    def so(self, name="kasor"):
        return (self.repo / "target" / "deploy" / f"{name}.so").read_text()


class Reuse(BuildCase):
    def test_a_second_build_of_the_same_sources_reuses_the_first(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        first = self.so()
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.assertEqual(self.sbf_builds(), [])
        self.assertEqual(self.so(), first)

    def test_an_edit_to_a_program_builds_again(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        first = self.so()
        self.write("programs/kasor/src/lib.rs", "// kasor, edited\n")
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.assertEqual(len(self.sbf_builds()), len(PROGRAMS))
        self.assertNotEqual(self.so(), first)

    def test_new_lock_file_build_recipe_or_tool_builds_again(self):
        changes = [
            lambda: self.write("Cargo.lock", "# bumped\n"),
            lambda: self.write("scripts/build.sh", (self.repo / "scripts/build.sh").read_text() + "\n"),
            lambda: self.env.update(SBF_VERSION="4.4.2"),
            lambda: self.env.update(ANCHOR_STUB_VERSION="0.32.0"),
        ]
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        for change in changes:
            change()
            self.run_script("build.sh", KASOR_REUSE_BUILD="1")
            self.assertEqual(len(self.sbf_builds()), len(PROGRAMS), change)

    def test_a_change_only_to_program_tests_or_the_sdk_reuses_the_build(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.write("programs/kasor/tests/draw.rs", "#[test] fn draw_more() {}\n")
        self.write("packages/sdk/src/index.ts", "export const changed = 1;\n")
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.assertEqual(self.sbf_builds(), [])

    def test_a_nightly_the_idl_build_installs_meanwhile_does_not_spoil_the_stamp(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.env.update(HAS_NIGHTLY="1")
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.assertEqual(self.sbf_builds(), [])

    def test_a_program_file_named_like_a_test_folder_still_counts(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.write("programs/kasor/src/tests/rules.rs", "// built into the program\n")
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.assertEqual(len(self.sbf_builds()), len(PROGRAMS))

    def test_a_moved_input_is_named_when_the_stamp_no_longer_matches(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.env.update(ANCHOR_STUB_VERSION="0.32.0")
        result = self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.assertIn("< anchor-cli 0.31.1", result.stderr)
        self.assertIn("> anchor-cli 0.32.0", result.stderr)

    def test_an_output_changed_after_the_build_is_not_trusted(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        (self.repo / "target/deploy/kasor.so").write_text("a manual build-sbf of a mutant\n")
        result = self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.assertEqual(len(self.sbf_builds()), len(PROGRAMS))
        self.assertIn("does not match", result.stderr)
        self.assertRegex(result.stderr, r"> [0-9a-f]{64}  target/deploy/kasor.so")

    def test_without_the_setting_every_build_is_from_source(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        self.run_script("build.sh")
        self.assertEqual(len(self.sbf_builds()), len(PROGRAMS))
        self.assertFalse((self.repo / "target/deploy/build-key").exists())

    def test_the_key_fails_without_a_tool_it_names(self):
        for tool in ("cargo", "anchor"):
            (self.repo / ".stubs" / tool).write_text("#!/usr/bin/env bash\nexit 127\n")
            result = subprocess.run(
                [str(self.repo / "scripts/program-key.sh")], cwd=self.repo, env=self.env, capture_output=True, text=True
            )
            self.assertNotEqual(result.returncode, 0, tool)


class Size(BuildCase):
    def test_size_reports_the_reused_builds_hash(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        stamp = (self.repo / "target/deploy/build-key").read_text()
        out = self.run_script("size.sh", KASOR_REUSE_BUILD="1").stdout
        self.assertEqual(self.sbf_builds(), [])
        sha = next(line.split()[1] for line in out.splitlines() if line.startswith("sha256 "))
        self.assertIn(f"{sha}  target/deploy/kasor.so", stamp)
        self.assertIn("sbpf 0x3", out)

    def test_a_variant_is_always_built_and_leaves_the_stamp_alone(self):
        self.run_script("build.sh", KASOR_REUSE_BUILD="1")
        stamp = (self.repo / "target/deploy/build-key").read_text()
        self.run_script("size.sh", KASOR_REUSE_BUILD="1", SBPF_ARCH="v0")
        self.assertEqual(len(self.sbf_builds()), 1)
        self.assertIn("--arch v0", self.sbf_builds()[0])
        self.assertEqual((self.repo / "target/deploy/build-key").read_text(), stamp)


class Suites(BuildCase):
    def calls(self):
        return [line for line in self.log.read_text().splitlines() if not line.startswith("cargo build-sbf")]

    def test_the_full_run_has_the_rust_and_sdk_suites(self):
        self.run_script("test.sh")
        self.assertEqual(
            self.calls()[-4:],
            [
                "fetch-cc-buyback",
                "cargo test -p kasor -p kasor_rooms",
                "pnpm install --frozen-lockfile",
                "pnpm --filter @kasor/sdk test",
            ],
        )

    def test_without_the_rust_suite_the_build_and_sdk_suite_still_run(self):
        self.run_script("test.sh", "--no-rust-suite", KASOR_REUSE_BUILD="1")
        self.assertEqual(len(self.sbf_builds()), len(PROGRAMS))
        self.assertNotIn("cargo test -p kasor -p kasor_rooms", self.calls())
        self.assertIn("fetch-cc-buyback", self.calls())
        self.assertIn("pnpm --filter @kasor/sdk test", self.calls())


if __name__ == "__main__":
    unittest.main()
