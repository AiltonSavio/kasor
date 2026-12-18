"""Exercise the actual publish trap with fake SSH, Wrangler and Worker commands."""
import os
import inputs
import json
import io
import tarfile
import sys
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parent
OLD = "1" * 36
NEW = "2" * 36


class Publish(unittest.TestCase):
    def execute(self, failure="", settings="false", site="beta", owner="kasor-beta", forced=""):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            web = root / "apps/web"
            (web / "scripts").mkdir(parents=True)
            shutil.copy(SCRIPT.parents[1] / "apps/web/wrangler.jsonc", web)
            (root / "origin.tar.gz").touch()
            (root / "version").write_text(OLD)
            for path, body in [
                (root / "ssh", '''
echo "$*" >> "$DEPLOY_DIR/log"
echo "phase refused 1.234s" >&2
echo "filtered text" >&2
if [[ $FAIL == unchanged && "$*" == *" deploy "* ]]; then printf "unchanged %040d\n" 1; fi
if [[ $FAIL == stall && "$*" == *" deploy "* ]]; then
  echo "phase receive 600.000s" >&2; echo "received 4096 bytes" >&2; exit 1
fi
if [[ $FAIL == outage && "$*" == *" report "* ]]; then exit 1; fi
if [[ $FAIL == finish* && "$*" == *" finish "* ]]; then exit 255; fi
if [[ "$*" == *" rollback "* ]]; then
  if [[ $FAIL == finish-unknown ]]; then exit 255; fi
  if [[ $FAIL == finish-accepted ]]; then echo accepted; fi
fi
if [[ $FAIL == purchase && "$*" == *" purchase-check "* ]]; then exit 1; fi
[[ $FAIL != check || "$*" != *" check "* ]]
'''),
                (root / "curl", '''
[[ $FAIL != owner ]] || exit 22
# The owner moves to kasor after the first lookups when FAIL=moved, as an apex switch during the deploy would.
if [[ $FAIL == moved ]] && (( $(cat "$DEPLOY_DIR/lookups" 2>/dev/null || echo 0) >= 1 )); then OWNER=kasor; fi
[[ $* != *"hostname=www.kasor.app"* ]] || echo $(( $(cat "$DEPLOY_DIR/lookups" 2>/dev/null || echo 0) + 1 )) > "$DEPLOY_DIR/lookups"
host=${!#}
host=${host##*hostname=}
printf '{"success":true,"result":[{"hostname":"%s","service":"%s"}]}' "$host" "$OWNER"
'''),
                (root / "wrangler", '''
if [[ $1 == r2 ]]; then
  echo "$*" >> "$DEPLOY_DIR/log"
  [[ $FAIL != storage || $3 != put ]]
  exit
fi
if [[ $* == *"deployments status"* ]]; then
  printf '{"versions":[{"version_id":"%s","percentage":100}]}' "$(cat "$DEPLOY_DIR/version")"
else
  echo "$*" >> "$DEPLOY_DIR/log"
  echo "${3%@100%}" > "$DEPLOY_DIR/version"
  if [[ $FAIL == deploy && $3 == "$NEW@100%" ]]; then exit 1; fi
fi
'''),
                (web / "scripts/cloudflare.sh", '''
echo "$*" >> "$DEPLOY_DIR/log"
if [[ $2 == upload ]]; then echo "$NEW"; fi
[[ "$FAIL" != "$2" ]]
''')]:
                path.write_text("#!/bin/bash\n" + body)
                path.chmod(0o700)
            result = subprocess.run(["bash", SCRIPT / "publish.sh", site, "a" * 40], cwd=root,
                                    capture_output=True, text=True, env={
                                        "PATH": f"{temp}:{os.environ['PATH']}", "DEPLOY_DIR": temp, "WRANGLER_BIN": str(root / "wrangler"),
                                        "OLD": OLD, "NEW": NEW, "FAIL": failure, "OWNER": owner,
                                        "UPDATE_SETTINGS": settings, "FORCE_PURCHASE_ALERT": forced, "ORIGIN_SSH_HOST": "example.org",
                                        "ORIGIN_SSH_KEY": "fake", "ORIGIN_SSH_KNOWN_HOSTS": "fake",
                                        "CLOUDFLARE_API_TOKEN": "fake", "CLOUDFLARE_ACCOUNT_ID": "fake"})
            if failure in ("owner", "unknown"):
                self.assertEqual(result.returncode, 1)
                self.assertIn("kasor.app is not on one known Worker", result.stderr)
                return (root / "log").read_text() if (root / "log").exists() else ""
            failed = failure not in ("", "outage", "unchanged", "purchase")
            self.stdout = result.stdout
            if failure == "stall":
                self.assertIn("received 4096 bytes", result.stderr)
            self.assertEqual(result.returncode, int(failed or failure == "outage"), result.stderr)
            self.assertNotIn("filtered text", result.stderr)
            if not failed:
                self.assertIn("phase refused 1.234s", result.stderr)
            if failure == "outage":
                self.assertIn("::error::Origin accepted", result.stdout)
            self.assertEqual((root / "version").read_text().strip(), OLD if failed and not failure.startswith("finish-") else NEW)
            return (root / "log").read_text()

    def test_public_and_upload_failures_restore_both(self):
        for failure in ["deploy", "check"]:
            log = self.execute(failure, "true")
            self.assertIn(" rollback beta ", log)
            self.assertIn(f"versions deploy {OLD}@100% --env beta", log)
            self.assertNotIn(" finish ", log)

    def test_dropped_finish_requires_confirmed_origin_rollback(self):
        for failure in ["finish-unknown", "finish-accepted"]:
            log = self.execute(failure)
            self.assertIn(" rollback beta ",log)
            self.assertNotIn(f"versions deploy {OLD}",log)
        self.assertIn(f"versions deploy {OLD}",self.execute("finish"))

    def test_a_slow_upload_reports_how_much_arrived(self):
        log = self.execute("stall")
        self.assertEqual(log.count(" deploy beta "), 1)
        self.assertIn(" rollback beta ", log)

    def test_the_release_goes_through_storage_and_is_removed_afterwards(self):
        for failure in ["", "stall", "unchanged"]:
            log = self.execute(failure)
            put = "r2 object put kasor-beta-backups/releases/" + "a" * 40 + ".tar.gz"
            gone = "r2 object delete kasor-beta-backups/releases/" + "a" * 40 + ".tar.gz"
            self.assertLess(log.index(put), log.index(" deploy beta "))
            self.assertLess(log.index(" deploy beta "), log.index(gone))
        log = self.execute("storage")
        self.assertNotIn(" deploy beta ", log)
        self.assertNotIn(f"versions deploy {NEW}", log)

    def test_scan_failure_never_switches(self):
        self.assertEqual(self.execute("scan"), "beta scan\n")

    def test_staging_before_stop(self):
        log = self.execute()
        self.assertLess(log.index("beta upload"),log.index(" deploy beta "))
        self.assertLess(log.index(" deploy beta "),log.index(f"versions deploy {NEW}"))
        self.assertNotIn(" deploy beta ",self.execute("upload"))
        log = self.execute("settings","true")
        self.assertNotIn(" deploy beta ",log)
        self.assertIn(f"versions deploy {OLD}",log)

    def test_monitor_fails_loudly_without_rollback(self):
        self.assertNotIn("rollback", self.execute("outage"))

    def test_worker_only_uses_running_sha(self):
        log = self.execute("unchanged")
        self.assertIn(f" check beta {1:040d} {NEW}", log)
        self.assertIn(f" finish beta {1:040d}", log)

    def test_a_purchase_is_checked_last_on_kasor_app_only_and_its_failure_fails_nothing(self):
        log = self.execute(site="mainnet", owner="kasor")
        self.assertTrue(log.rstrip().endswith(" purchase-check mainnet " + "a" * 40), log)
        self.assertLess(log.index(" report mainnet "), log.index(" purchase-check mainnet "))
        log = self.execute("purchase", site="mainnet", owner="kasor")
        self.assertIn("::warning::", self.stdout)
        self.assertNotIn("rollback", log)
        self.assertNotIn("purchase-check", self.execute())
        self.assertNotIn("purchase-check", self.execute(site="mainnet", owner="kasor-beta"))
        self.assertNotIn("purchase-check", self.execute("outage", site="mainnet", owner="kasor"))

    def test_the_purchase_check_names_the_pushed_commit_and_can_be_told_to_fail(self):
        log = self.execute("unchanged", site="mainnet", owner="kasor", forced="true")
        self.assertTrue(log.rstrip().endswith(" purchase-check mainnet " + "a" * 40 + " forced"), log)

    def test_inputs(self):
        tree = b"100644 blob a\tapps/web/src/a.ts\0"
        original = inputs.fingerprint(tree, ["beta"])
        for path in ["programs/token/src/lib.rs", "apps/web/test/a.ts", "tickets/x", "docs/x", "README.md", "scripts/deploy/test_origin.py"]:
            self.assertEqual(inputs.scope(path), "skip")
        for path in ["apps/web/worker/index.ts","apps/web/wrangler.jsonc"]:
            self.assertEqual(inputs.scope(path), "worker")
            self.assertEqual(inputs.fingerprint(tree + b"100644 blob b\t" + path.encode(), ["beta"]), original)
        for path in ["pnpm-lock.yaml", "apps/service/x.ts", "apps/web/scripts/origin.mjs", "unknown"]:
            self.assertNotEqual(inputs.fingerprint(tree + b"100644 blob b\t" + path.encode(), ["beta"]), original)
        self.assertNotEqual(inputs.fingerprint(tree, ["mainnet"]), original)

    def test_publisher_requires_lock(self):
        config = json.loads((SCRIPT / "cli/package.json").read_text())
        self.assertEqual(config["dependencies"], {"wrangler":"4.171.0"})
        job = (SCRIPT.parents[1] / ".github/workflows/deploy.yml").read_text().split("  deploy:")[1]
        self.assertIn("package-lock.json",job)
        self.assertIn('npm ci --prefix "$cli" --ignore-scripts',job)
        self.assertNotIn("npm install",job)
        build = (SCRIPT.parents[1] / ".github/workflows/deploy.yml").read_text().split("  deploy:")[0]
        for switch in ("vars.DEPLOY_BETA == 'on'", "vars.DEPLOY_MAINNET == 'on'"):
            self.assertIn(switch, build)

    def test_mainnet_is_checked_where_it_is_served(self):
        for owner, address in [("kasor-beta", "preview"), ("kasor", "apex")]:
            log = self.execute(site="mainnet", owner=owner)
            self.assertRegex(log, rf" check mainnet a{{40}} {NEW} {address}\n")
        self.assertIn(f" check beta {'a' * 40} {NEW} beta\n", self.execute(owner="kasor"))
        for failure, owner in [("owner", "kasor"), ("unknown", "kasor-apex")]:
            self.assertEqual(self.execute(failure, site="mainnet", owner=owner), "")

    def test_an_apex_switch_during_the_deploy_restores_both(self):
        log = self.execute("moved", site="mainnet")
        self.assertNotIn(" check mainnet ", log)
        self.assertIn(" rollback mainnet ", log)
        self.assertIn(f"versions deploy {OLD}@100% --env mainnet", log)

    def test_success(self):
        log = self.execute()
        self.assertNotIn("settings", log)
        self.assertNotIn("rollback", log)
        self.assertIn(f"{NEW} beta", log)
        self.assertIn("kasor-beta@example.org finish beta ", log)
        log = self.execute(site="mainnet", settings="true")
        self.assertIn("mainnet settings", log)
        self.assertIn("kasor-mainnet@example.org finish mainnet ", log)


class Artifact(unittest.TestCase):
    def test_unpack_only_static_assets_entry_and_marker(self):
        for item, success in [("assets/app.js",True),("../scripts/cloudflare.sh",False),("bundle/link",False)]:
            with tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                web = root / "apps/web"
                web.mkdir(parents=True)
                archive = root / "worker.tar.gz"
                with tarfile.open(archive,"w:gz") as tar:
                    for name in ("bundle/index.js","kasor-target",item):
                        entry = tarfile.TarInfo(name)
                        if name == "bundle/link":
                            entry.type = tarfile.SYMTYPE
                            entry.linkname = "index.js"
                        else:
                            entry.size = 1
                        tar.addfile(entry,io.BytesIO(b"x"))
                result=subprocess.run([sys.executable,"-B",SCRIPT / "unpack-worker.py",archive],
                                      cwd=root,capture_output=True)
                self.assertEqual(result.returncode == 0,success)
                self.assertFalse((web / "scripts/cloudflare.sh").exists())


if __name__ == "__main__":
    unittest.main()
