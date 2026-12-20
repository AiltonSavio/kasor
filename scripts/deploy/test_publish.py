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
BEFORE = "3" * 36


class Publish(unittest.TestCase):
    def execute(self, failure="", settings="false", site="beta", owner="kasor-beta", back=False, release="", forced="",
                bots="", actions=False):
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
if [[ "$*" == *" bots "* ]]; then cat > "$DEPLOY_DIR/bots-received"; [[ $FAIL != bots ]]; exit; fi
echo "phase refused 1.234s" >&2
echo "filtered text" >&2
if [[ $FAIL == unchanged && "$*" == *" deploy "* ]]; then printf "unchanged %040d\n" 1; fi
if [[ "$*" == *" previous "* ]]; then
  if [[ $FAIL == old-receiver ]]; then exit 1; fi
  if [[ $FAIL == format ]]; then echo "refused: release c changed purchases.sqlite from schema 2 to 3"; exit 3; fi
  if [[ $FAIL == drift ]]; then printf "%040d $BEFORE $NEW\n" 7; else printf "%040d $BEFORE $OLD\n" 7; fi
fi
if [[ ($FAIL == worker-only || $FAIL == finish-heard || $FAIL == finish-lost) && "$*" == *" back "* ]]; then printf "unchanged %040d\n" 7; fi
if [[ $FAIL == switch && "$*" == *" back "* ]]; then exit 1; fi
if [[ "$*" == *" served "* ]]; then
  if [[ $FAIL == finish-heard ]]; then echo "$BEFORE"; else exit 1; fi
fi
if [[ $FAIL == held && "$*" == *" deploy "* && "$*" != *" release $BEFORE" ]]; then
  echo "refused: release c was withdrawn by going back"; exit 3
fi
if [[ $FAIL == late-refusal && "$*" == *" back "* ]]; then echo "refused: a switch is pending"; exit 3; fi
if [[ $FAIL == stall && "$*" == *" deploy "* ]]; then
  echo "phase receive 600.000s" >&2; echo "received 4096 bytes" >&2; exit 1
fi
if [[ $FAIL == outage && "$*" == *" report "* ]]; then exit 1; fi
if [[ $FAIL == finish* && "$*" == *" finish "* ]]; then exit 255; fi
if [[ "$*" == *" rollback "* ]]; then
  if [[ $FAIL == finish-unknown ]]; then exit 255; fi
  if [[ $FAIL == finish-accepted || $FAIL == finish-heard || $FAIL == finish-lost ]]; then echo accepted; fi
fi
if [[ $FAIL == purchase && "$*" == *" purchase-check "* ]]; then exit 1; fi
[[ $FAIL != check || "$*" != *" check "* ]]
'''),
                (root / "curl", '''
if [[ $* == *"/versions?"* ]]; then
  echo "$*" >> "$DEPLOY_DIR/log"
  [[ $FAIL != unreadable ]] || exit 22
  # The shape Cloudflare answered on beta: id, number, metadata (source, created_on) and annotations, where a
  # version Wrangler uploaded says "version_upload". Cloudflare's reference names it "upload".
  by=version_upload
  case $FAIL in settings) by=secret ;; rollback) by=rollback ;; promotion) by=promotion ;; newname) by=something_new ;;
    missing) by= ;; esac
  item() {
    local note='"workers/triggered_by":"'"$3"'"'
    [[ -n $3 ]] || note=
    printf '{"annotations":{%s},"id":"%s","metadata":{"author_email":"x","author_id":"x","created_on":"2026-12-18T%s:01:02.345678Z","modified_on":"2026-12-18T%s:01:02.345678Z","source":"wrangler"},"number":%s}' \
      "$note" "$1" "$2" "$2" "$2"
  }
  if [[ $* == *"&page=1" ]]; then
    printf '{"success":true,"errors":[],"messages":[],"result":{"items":[%s,%s]}}' "$(item "$OLD" 12 version_upload)" "$(item x 11 "$by")"
  elif [[ $* == *"&page=2" && $FAIL != far ]]; then
    printf '{"success":true,"errors":[],"messages":[],"result":{"items":[%s]}}' "$(item "$BEFORE" 10 upload)"
  else
    printf '{"success":true,"errors":[],"messages":[],"result":{"items":[%s]}}' "$(item y 09 version_upload)"
  fi
  exit
fi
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
if [[ ${SETTINGS##*/} == bots ]]; then
  echo "bots-scan $* $(stat -c %a "$SETTINGS") $(cat "$SETTINGS")" >> "$DEPLOY_DIR/log"
  [[ $FAIL != botscan ]]; exit
fi
echo "$*" >> "$DEPLOY_DIR/log"
if [[ $2 == upload ]]; then echo "$NEW"; fi
[[ "$FAIL" != "$2" ]]
''')]:
                path.write_text("#!/bin/bash\n" + body)
                path.chmod(0o700)
            result = subprocess.run(["bash", SCRIPT / "publish.sh", site, "back" if back else "a" * 40], cwd=root,
                                    capture_output=True, text=True, env={
                                        "PATH": f"{temp}:{os.environ['PATH']}", "DEPLOY_DIR": temp, "WRANGLER_BIN": str(root / "wrangler"),
                                        "OLD": OLD, "NEW": NEW, "BEFORE": BEFORE, "FAIL": failure, "OWNER": owner,
                                        "LEAVE_COMMIT": "c" * 40, "LEAVE_WORKER": BEFORE if failure == "moved-on" else OLD,
                                        "UPDATE_SETTINGS": settings, "RELEASE_HOLD": release, "FORCE_PURCHASE_ALERT": forced, "ORIGIN_SSH_HOST": "example.org",
                                        "ORIGIN_SSH_KEY": "fake", "ORIGIN_SSH_KNOWN_HOSTS": "fake",
                                        "CLOUDFLARE_API_TOKEN": "fake", "CLOUDFLARE_ACCOUNT_ID": "fake",
                                        **({"ORIGIN_BOTS": bots} if bots else {}),
                                        **({"GITHUB_ACTIONS": "true"} if actions else {})})
            self.bots_file_left = (root / "bots").exists()
            received = root / "bots-received"
            self.bots_received = received.read_text() if received.exists() else None
            if failure in ("owner", "unknown"):
                self.assertEqual(result.returncode, 1)
                self.assertIn("kasor.app is not on one known Worker", result.stderr)
                return (root / "log").read_text() if (root / "log").exists() else ""
            failed = failure not in ("", "outage", "unchanged", "worker-only", "purchase") and not (failure == "held" and release == BEFORE)
            self.stdout = result.stdout
            if failure == "stall":
                self.assertIn("received 4096 bytes", result.stderr)
            self.assertEqual(result.returncode, int(failed or failure == "outage"), result.stderr)
            self.assertNotIn("filtered text", result.stderr)
            if not failed:
                self.assertIn("phase refused 1.234s", result.stderr)
            if failure == "outage":
                self.assertIn("::error::Origin accepted", result.stdout)
            landed = BEFORE if back else NEW
            self.assertEqual((root / "version").read_text().strip(),
                             OLD if failed and failure not in ("finish-unknown", "finish-accepted", "finish-heard") else landed)
            self.reason = result.stderr
            self.said = result.stdout
            return (root / "log").read_text() if (root / "log").exists() else ""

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
        self.assertIn("purchase-check", self.execute("outage", site="mainnet", owner="kasor"))

    def test_the_purchase_check_names_the_pushed_commit_and_can_be_told_to_fail(self):
        log = self.execute("unchanged", site="mainnet", owner="kasor", forced="true")
        self.assertTrue(log.rstrip().endswith(" purchase-check mainnet " + "a" * 40 + " forced"), log)

    def test_inputs(self):
        tree = b"100644 blob a\tapps/web/src/a.ts\0"
        original = inputs.fingerprint(tree, ["beta"])
        for path in [
            "programs/token/src/lib.rs",
            "apps/web/test/a.ts",
            "tickets/x",
            "docs/x",
            "README.md",
            "scripts/deploy/test_origin.py",
            "apps/web/scripts/operator-board.html",
            "apps/web/scripts/operator-board.ts",
        ]:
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

    def test_going_back_moves_the_origin_and_the_worker_to_the_previous_release_together(self):
        log = self.execute(back=True)
        steps = [line for line in log.splitlines() if "example.org" in line or "versions deploy" in line]
        target = "%040d" % 7
        self.assertEqual([step.split("example.org ")[-1] for step in steps], [
            f"previous beta {'c' * 40}", f"back beta {target}", f"versions deploy {BEFORE}@100% --env beta --yes",
            f"check beta {target} {BEFORE} beta", f"finish beta {target}", f"report beta {target}"])
        self.assertNotIn("upload", log)
        self.assertNotIn("scan", log)
        # The target was made before the newest page of versions: the list is read on until it is found.
        self.assertIn("workers/scripts/kasor-beta/versions?per_page=100&page=2", log)
        self.assertEqual(self.execute(back=True, site="mainnet").count("workers/scripts/kasor/versions?"), 2)
        self.assertIn(f"Left: origin {'c' * 40} on Worker {OLD}. The branch still holds it, and this site now holds "
                      f"deploys. Push its revert or its fix, then start Deploy website by hand with release hold {OLD}.", self.said)

    def test_going_back_refuses_before_anything_changes(self):
        for failure, reason in [
                ("format", "Not gone back: release c changed purchases.sqlite from schema 2 to 3. Nothing was changed."),
                ("old-receiver", "the server refused without a reason or did not answer"),
                ("moved-on", f"the live Worker is {OLD}, not {BEFORE}"),
                ("drift", f"the server last accepted Worker {NEW}, but {OLD} is live"),
                ("settings", f"the Worker's settings changed since version {BEFORE}"),
                # Only an upload keeps the settings. Every other way a version is made refuses, and so does a name
                # Cloudflare may add later or a version that says nothing.
                ("rollback", f"the Worker's settings changed since version {BEFORE}"),
                ("promotion", f"the Worker's settings changed since version {BEFORE}"),
                ("newname", f"the Worker's settings changed since version {BEFORE}"),
                ("missing", f"the Worker's settings changed since version {BEFORE}"),
                ("far", "its versions could not be read"),
                ("unreadable", "its versions could not be read")]:
            log = self.execute(failure, back=True)
            self.assertIn(reason, self.reason, failure)
            self.assertNotIn(" back ", log)
            self.assertNotIn("versions deploy", log)
            self.assertNotIn("rollback", log)

    def test_a_refusal_at_the_switch_rolls_nothing_back(self):
        log = self.execute("late-refusal", back=True)
        self.assertIn("Not gone back: a switch is pending. Nothing was changed.", self.reason)
        self.assertNotIn("rollback", log)
        self.assertNotIn("versions deploy", log)
        self.assertNotIn("Deployment failed", self.reason)

    def test_a_failed_switch_back_restores_what_was_live(self):
        log = self.execute("switch", back=True)
        self.assertIn("rollback beta", log)
        self.assertNotIn("versions deploy", log)
        log = self.execute("check", back=True)
        self.assertIn("rollback beta", log)
        self.assertIn(f"versions deploy {OLD}@100%", log)

    def test_a_worker_only_step_back_the_server_accepted_is_left_in_place_when_its_answer_was_lost(self):
        log = self.execute("finish-heard", back=True)
        self.assertIn("served beta", log)
        self.assertNotIn(f"versions deploy {OLD}@100%", log)
        self.assertIn(f"The server accepted Worker {BEFORE}. It is left in place", self.reason)
        # A server that cannot say so gets the Worker that was live back, as before.
        log = self.execute("finish-lost", back=True)
        self.assertIn(f"versions deploy {OLD}@100%", log)

    def test_a_held_site_refuses_a_deploy_and_says_how_to_release_it(self):
        log = self.execute("held")
        self.assertIn("release c was withdrawn by going back", self.reason)
        self.assertNotIn(f"versions deploy {NEW}@100%", log)
        log = self.execute("held", release=BEFORE)
        self.assertIn("deploy beta " + "a" * 40 + " release " + BEFORE, log)
        self.assertIn(f"versions deploy {NEW}@100%", log)
        # GitHub hands an unset text input over as an empty value, and a careless one as anything.
        for unset in "", "false", "true", "release":
            self.assertNotIn(" release", self.execute(release=unset).split("deploy beta")[1].splitlines()[0])

    def test_going_back_on_kasor_app_checks_a_purchase_on_the_release_it_put_live(self):
        target = "%040d" % 7
        log = self.execute(back=True, site="mainnet", owner="kasor")
        self.assertTrue(log.rstrip().endswith(" purchase-check mainnet " + target), log)
        self.assertNotIn("purchase-check mainnet back", log)
        self.assertLess(log.index(" report mainnet "), log.index(" purchase-check mainnet "))
        log = self.execute("worker-only", back=True, site="mainnet", owner="kasor")
        self.assertTrue(log.rstrip().endswith(" purchase-check mainnet " + target), log)

    def test_a_worker_only_step_back_moves_the_worker_alone(self):
        log = self.execute("worker-only", back=True)
        self.assertIn(f"versions deploy {BEFORE}@100%", log)
        self.assertIn("finish beta", log)

    def test_success(self):
        log = self.execute()
        self.assertNotIn("settings", log)
        self.assertNotIn("rollback", log)
        self.assertIn(f"{NEW} beta", log)
        self.assertIn("kasor-beta@example.org finish beta ", log)
        log = self.execute(site="mainnet", settings="true")
        self.assertIn("mainnet settings", log)
        self.assertIn("kasor-mainnet@example.org finish mainnet ", log)

    def test_the_bots_settings_reach_the_server_before_anything_moves_even_when_the_release_is_unchanged(self):
        settings = "TELEGRAM_BOT=off\nTELEGRAM_BOT_TOKEN=123456789:" + "T" * 35
        for failure in ("", "unchanged"):
            log = self.execute(failure, bots=settings)
            self.assertEqual(self.bots_received, settings + "\n")
            lines = log.splitlines()
            sent = next(i for i, line in enumerate(lines) if " bots beta " in line)
            self.assertLess(sent, next(i for i, line in enumerate(lines) if " deploy beta " in line))
            self.assertNotIn("T" * 35, self.said + self.reason)
        self.execute()
        self.assertIsNone(self.bots_received)

    def test_the_worker_is_searched_for_the_bots_tokens_before_anything_moves(self):
        settings = "TELEGRAM_BOT=off\nTELEGRAM_BOT_TOKEN=123456789:" + "T" * 35
        log = self.execute(bots=settings)
        self.assertIn("bots-scan beta scan 600 " + settings, log)
        log = self.execute("botscan", bots=settings)
        self.assertFalse(self.bots_file_left)
        self.assertNotIn(" bots beta ", log)
        self.assertNotIn(" deploy beta ", log)
        self.assertNotIn("T" * 35, self.said + self.reason)
        self.execute("badbots", bots="TELEGRAM_BOT=$(id)")
        self.assertIsNone(self.bots_received)

    def test_on_github_the_bots_tokens_are_masked_in_the_log(self):
        token = "123456789:" + "T" * 35
        self.execute(bots=f"TELEGRAM_BOT=off\nTELEGRAM_BOT_TOKEN={token}", actions=True)
        self.assertIn(f"::add-mask::{token}\n", self.said)
        self.assertNotIn("::add-mask::off", self.said)
        self.execute(bots=f"TELEGRAM_BOT_TOKEN={token}")
        self.assertNotIn(token, self.said)

    def test_refused_bots_settings_change_nothing(self):
        log = self.execute("bots", bots="TELEGRAM_BOT=off")
        self.assertNotIn(" deploy beta ", log)
        self.assertIn("The server refused the bots' settings", self.reason)


class Back(unittest.TestCase):
    def test_the_workflow_shares_the_deploys_group_and_names_the_release_to_leave(self):
        workflows = SCRIPT.parents[1] / ".github/workflows"
        back, deploy = (workflows / "back.yml").read_text(), (workflows / "deploy.yml").read_text()
        group = "  group: website-${{ github.ref_name }}\n  cancel-in-progress: false\n"
        self.assertIn(group, back)
        self.assertIn(group, deploy)
        self.assertIn("RELEASE_HOLD: ${{ github.event_name == 'workflow_dispatch' && inputs.release_hold || '' }}", deploy)
        for line in ['publish.sh "$SITE" back', "LEAVE_COMMIT: ${{ inputs.leave_commit }}",
                     "LEAVE_WORKER: ${{ inputs.leave_worker }}",
                     # Without bash's pipefail the step would end on tee's status, and a refusal would read as done.
                     "        shell: bash\n        run: scripts/deploy/publish.sh", "environment: ${{ github.ref == 'refs/heads/main' && 'production' || 'beta' }}"]:
            self.assertIn(line, back)

    def command(self, headers, watch=0, job="success", named=()):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name, body in [
                    ("curl", f'echo "$*" >> "{root}/log"; printf \'{headers}\''),
                    ("gh", f'echo "$*" >> "{root}/log"\nif [[ $2 == list ]]; then cat "{root}/run" 2>/dev/null || echo 0; fi\n'
                           f'if [[ $2 == view && $* == *--log* ]]; then echo "x Worker {"7" * 36} / origin {"d" * 40}"; '
                           f'elif [[ $2 == view ]]; then echo {job}; fi\n'
                           f'if [[ $2 == run ]]; then echo 9 > "{root}/run"; fi\nif [[ $2 == watch ]]; then exit {watch}; fi'),
                    ("sleep", "")]:
                (root / name).write_text("#!/bin/bash\n" + body)
                (root / name).chmod(0o700)
            result = subprocess.run(["bash", SCRIPT / "back.sh", "mainnet", *named], capture_output=True, text=True,
                                    env={"PATH": f"{temp}:{os.environ['PATH']}"})
            return result, (root / "log").read_text() if (root / "log").exists() else ""

    def test_the_command_names_the_live_release_it_read_from_the_site(self):
        commit, worker = "c" * 40, "1" * 36
        result, log = self.command(f"HTTP/2 400\\r\\nX-Kasor-Origin: {commit}\\r\\nx-kasor-version: {worker}\\r\\n")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("https://kasor.app/api/cc/generatePack", log)
        self.assertIn(f"workflow run back.yml --ref main -f site=mainnet -f leave_commit={commit} -f leave_worker={worker}", log)
        self.assertIn("run watch 9 --exit-status", log)
        result, _ = self.command(f"HTTP/2 400\\r\\nx-kasor-origin: {commit}\\r\\nx-kasor-version: {worker}\\r\\n", watch=1)
        self.assertEqual(result.returncode, 1)
        self.assertIn("A cancelled run changed nothing", result.stderr)
        # A run whose job was skipped (the site's deploys are switched off) ends without failing.
        result, _ = self.command(f"HTTP/2 400\\r\\nx-kasor-origin: {commit}\\r\\nx-kasor-version: {worker}\\r\\n", job="skipped")
        self.assertEqual(result.returncode, 1)

    def test_a_site_that_is_down_is_left_by_what_the_last_finished_run_put_live(self):
        result, log = self.command("HTTP/2 503\\r\\n")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"-f leave_commit={'d' * 40} -f leave_worker={'7' * 36}", log)
        self.assertIn("The site does not name its release", result.stderr)

    def test_the_release_to_leave_can_be_named_by_hand(self):
        result, log = self.command("HTTP/2 503\\r\\n", named=("e" * 40, "8" * 36))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"-f leave_commit={'e' * 40} -f leave_worker={'8' * 36}", log)
        self.assertNotIn("generatePack", log)
        result, log = self.command("HTTP/2 503\\r\\n", named=("e" * 40,))
        self.assertEqual(result.returncode, 2)
        self.assertNotIn("workflow run", log)


class WorkerInput(unittest.TestCase):
    def build(self, extra):
        with tempfile.TemporaryDirectory() as temp:
            Path(temp, "settings").write_text(
                "RPC_UPSTREAM_URL=https://rpc.test/?k=1\nNEXT_PUBLIC_SITE_URL=https://beta.kasor.app\n"
                "NEXT_PUBLIC_NETWORK=devnet\n" + extra)
            result = subprocess.run(["node", SCRIPT / "build-input.mjs"], capture_output=True, text=True,
                                    env={"PATH": os.environ["PATH"], "DEPLOY_DIR": temp, "SITE": "beta"})
            return result, (Path(temp, "worker").read_text() if Path(temp, "worker").exists() else None)

    def test_the_bots_settings_never_become_a_workers(self):
        result, worker = self.build("")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("RPC_UPSTREAM_URL=", worker)
        for extra in ("TELEGRAM_BOT_TOKEN=123456789:" + "T" * 35 + "\n", "DISCORD_BOT=on\n"):
            result, worker = self.build(extra)
            self.assertNotEqual(result.returncode, 0)
            self.assertIsNone(worker)
            self.assertNotIn("T" * 35, result.stdout + result.stderr)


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
