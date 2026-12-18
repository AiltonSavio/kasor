"""Run setup ordering with fake accounts, service manager, backup and archive."""
import sqlite3
from contextlib import closing
import subprocess
from pathlib import Path
import tempfile
import unittest


REAL_SEED = '''eval "$(sed -n '/^seed_checkout() {/,/^}/p' server-setup.sh)"; as_account() { shift; "$@"; }; '''


class Setup(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)

    def shell(self, command, site="mainnet", failure=False):
        script = r'''
source ./server-setup.sh
site=$1
stage=$2
state=$stage/state
old=/example/kasor
user=kasor-$site
home=$stage
root=$stage/mainnet
event() { echo "$*" >> "$stage/events"; }
legacy() {
  event legacy "$@"
  if [[ $1 == show ]]; then echo inactive; fi
}
manager() { event manager "$@"; }
as_site() {
  if [[ $1 == test ]]; then return 1; fi
  event verify
}
as_account() { event backup "$@"; }
mark() { touch "$stage/$1"; }
install_site() { event install; }
protect_ports() { :; }
preflight() { event preflight; }
archive_legacy() { event archive; mark archived; }
authorize() { event authorize; }
import_records() { event import "$@"; }
seed_checkout() { event seed "$@"; }
'''
        result = subprocess.run(["bash", "-c", script + command, "test", site, self.path],
                                cwd=Path(__file__).parent, capture_output=True, text=True)
        self.assertEqual(result.returncode != 0, failure, result.stderr)
        self.assertEqual(result.stdout, "")
        events = self.path / "events"
        return events.read_text() if events.exists() else ""

    def test_check_never_modifies(self):
        target = self.path / "vpc-target"
        target.write_text("127.0.0.1:3217\n")
        self.shell("run_plan --check")
        self.assertEqual(list(self.path.iterdir()), [target])
        self.assertEqual(target.read_text(), "127.0.0.1:3217\n")

    def test_check_requires_recorded_ipv4_loopback_and_site_port(self):
        self.shell("run_plan --check", failure=True)
        for address in ["localhost:3217", "[::1]:3217", "127.0.0.2:3217", "127.0.0.1:3216"]:
            (self.path / "vpc-target").write_text(address+"\n")
            self.shell("run_plan --check", failure=True)
        self.shell("run_plan --check", "beta")

    def test_no_mainnet_operations_for_beta(self):
        events = self.shell("run_plan", "beta")
        for word in ("mainnet", "legacy", "archive", "kasor-backup /"):
            self.assertNotIn(word, events)

    def test_import_keeps_sidecars_and_journal_without_copying_unrelated_files(self):
        source = self.path / "source"
        backup = source / "backup"
        backup.mkdir(parents=True)
        files = ["purchases.sqlite", "checkout.sqlite", "checkout.sqlite.pages",
                 "referrals.sqlite", "checkout.sqlite-wal", "referrals.sqlite-journal"]
        for file in files + ["unrelated", "backup/accepted.jsonl", "backup/purchases-devnet-1.sqlite"]:
            (source / file).write_text(file)
        self.shell(r"""
source ./server-setup.sh
network=devnet
as_site() { "$@"; }
import_records "$stage/source"
""", "beta")
        state = self.path / "state"
        self.assertEqual({file.name for file in (state / "records").iterdir()}, set(files))
        self.assertEqual((state / "backup/accepted.jsonl").read_text(), "backup/accepted.jsonl")
        self.assertTrue((state / "backup/purchases-devnet-1.sqlite").is_file())

    def test_mainnet_order_and_resume(self):
        events = self.shell("run_plan; run_plan")
        expected = ["preflight", "disable --now kasor-mainnet.service", "backup kasor", "disable --now kasor-backup",
                    "import ", "enable --now kasor-backup", "enable --now kasor-recover", "verify",
                    "start kasor-backup", "authorize"]
        positions = [events.index(step) for step in expected]
        self.assertEqual(positions, sorted(positions))
        self.assertNotIn("archive",events)
        for step in ("backup kasor", "import ", "preflight"):
            self.assertEqual(events.count(step), 1)

    def test_failed_final_backup_keeps_timer_and_saves_progress(self):
        events = self.shell('as_account() { return 1; }; run_plan', failure=True)
        self.assertIn("disable --now kasor-mainnet", events)
        self.assertTrue((self.path / "stopped").exists())
        self.assertNotIn("kasor-backup", events)
        self.assertNotIn("import", events)

    def test_check_refuses_missing_port_guard(self):
        (self.path / "vpc-target").write_text("127.0.0.1:3217\n")
        self.shell('protect_ports() { return 1; }; run_plan --check', failure=True)
        for site, port in [("beta",3216),("mainnet",3217)]:
            self.shell(f"""
            rules=$(bind_rules)
            grep -qx 'SocketBindDeny=tcp:3216-3217' <<< "$rules"
            grep -qx 'SocketBindDeny=tcp:3316-3317' <<< "$rules"
            grep -qx 'SocketBindAllow=tcp:{port}' <<< "$rules"
            grep -qx 'SocketBindAllow=tcp:{port+100}' <<< "$rules"
            [[ $(grep -c SocketBindAllow <<< "$rules") == 2 ]]
            """, site)

    def test_bad_baseline_keeps_old_writer_running(self):
        events = self.shell('preflight() { event preflight; return 1; }; run_plan', failure=True)
        self.assertEqual(events.splitlines(), ["install","seed /example/kasor/state/mainnet","preflight"])

    def test_archive_only_by_explicit_command(self):
        self.shell("run_plan --archive", failure=True)
        events = self.shell("run_plan; run_plan --archive")
        self.assertGreater(events.index("archive"), events.index("authorize"))

    def test_undo_before_new_start_and_never_after_archive(self):
        start = 'old="$stage/legacy"; mkdir -p "$old/mainnet/kasor"; touch "$stage/stopped"; '
        self.shell(start + 'touch "$stage/archived"; undo', failure=True)
        self.shell(start + 'rm "$stage/archived"; touch "$stage/activating"; undo', failure=True)
        events = self.shell(start + 'rm "$stage/activating"; undo')
        self.assertLess(events.index("disable --now kasor-mainnet"),events.index("legacy enable --now"))
        self.assertTrue((self.path/"undone").exists())

    def test_settings_require_one_assignment_and_at_most_two_values(self):
        first, second = "a" * 64, "b" * 64
        for value, reject in [("",True),("short",True),(first,False),(first+","+second,False),
                              (",".join([first,second,first]),True),(first+"\nORIGIN_SHARED_SECRET="+second,True)]:
            (self.path / "fixture").write_text("ORIGIN_SHARED_SECRET=" + value)
            self.shell('check_settings "$stage/fixture"', failure=reject)

    def test_old_path_rejected_silently(self):
        for path, reject in [("/example/kasor/x", True), ("/example/kasor", True), ("/example/kasor-mainnet/x", False)]:
            (self.path / "fixture").write_text(path)
            self.shell('check_paths "$stage/fixture"', failure=reject)

    def test_a_site_without_token_pages_gets_an_empty_checkout_pair(self):
        self.shell(REAL_SEED + 'mkdir "$stage/old"; seed_checkout "$stage/old"')
        for file in ("checkout.sqlite", "checkout.sqlite.pages"):
            path = self.path / "old" / file
            self.assertGreater(path.stat().st_size, 0)
            with closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute("pragma user_version").fetchone(), (0,))
                self.assertEqual(db.execute("select count(*) from sqlite_schema").fetchone(), (0,))
        self.assertEqual(sorted(p.name for p in (self.path / "old").iterdir()), ["checkout.sqlite", "checkout.sqlite.pages"])

    def test_an_existing_checkout_file_is_never_touched(self):
        (self.path / "old").mkdir()
        (self.path / "old/checkout.sqlite").write_text("kept")
        self.shell(REAL_SEED + 'seed_checkout "$stage/old"')
        self.assertEqual((self.path / "old/checkout.sqlite").read_text(), "kept")
        self.assertFalse((self.path / "old/checkout.sqlite.pages").exists())

    def test_the_board_key_only_forwards_to_its_own_site(self):
        real = r"""eval "$(sed -n '/^site_port() {/,/^}/p;/^logins() {/,/^}/p;/^one_key() {/,/^}/p;/^authorize() {/,/^}/p' server-setup.sh)"
put() { cat > "$stage/keys"; }
echo "ssh-ed25519 AAAAdeploy runner" > "$stage/deploy.pub"
"""
        self.shell(real + "authorize")
        deploy = 'restrict,command="%s/bin/origin-receive.py mainnet" ssh-ed25519 AAAAdeploy runner\n' % self.path
        self.assertEqual((self.path / "keys").read_text(), deploy)
        self.shell(real + 'echo "ssh-ed25519 AAAAboard board" > "$stage/board.pub"; authorize')
        board = 'restrict,port-forwarding,permitopen="127.0.0.1:3217",command="/bin/false" ssh-ed25519 AAAAboard board\n'
        self.assertEqual((self.path / "keys").read_text(), deploy + board)
        self.shell(real + 'echo "ssh-ed25519 AAAAboard board" > "$stage/board.pub"; authorize; cat "$stage/keys" > /dev/null',
                   site="beta")
        self.assertIn('permitopen="127.0.0.1:3216"', (self.path / "keys").read_text())
        for bad in ['ssh-ed25519 AAAAdeploy same', 'ssh-ed25519 AAAAboard x\nssh-ed25519 AAAAmore y',
                    'command="/bin/sh" ssh-ed25519 AAAAboard x', 'ssh-ed25519 AAAAboard x" y']:
            (self.path / "keys").unlink(missing_ok=True)
            (self.path / "board.pub").write_text(bad + "\n")
            self.shell(real + "set -e; authorize", failure=True)
            self.assertFalse((self.path / "keys").exists())

    def test_alerts_install_only_well_formed_settings_and_prove_them_first(self):
        real = r"""eval "$(sed -n '/^alert_settings() {/,/^}/p;/^alerts() {/,/^}/p' server-setup.sh)"
put() { event put "$1" "$2"; cat > /dev/null; }
as_site() { event site "$@"; }
"""
        good = "ALERT_TELEGRAM_TOKEN=123456:" + "a" * 35 + "\nALERT_TELEGRAM_CHAT=42\n"
        (self.path / "alert.env").write_text(good)
        self.shell(real + "set -e; alerts")
        events = (self.path / "events").read_text().splitlines()
        home = str(self.path)
        self.assertEqual(events, [
            f"put 700 {home}/bin/kasor-alert.py",
            f"put 600 {home}/.config/systemd/user/kasor-alert@.service",
            f"put 600 {home}/state/alert.env.new",
            f"site {home}/bin/kasor-alert.py mainnet test {home}/state/alert.env.new",
            f"site mv -Tf {home}/state/alert.env.new {home}/state/alert.env",
            "manager daemon-reload",
            "manager enable kasor-alert@mainnet.service",
            "manager restart kasor-alert@mainnet.service",
        ])
        (self.path / "events").unlink()
        self.shell(real + 'as_site() { event site "$@"; [[ $3 != test ]]; }; set -e; alerts', failure=True)
        failed = (self.path / "events").read_text()
        self.assertNotIn("mv -Tf", failed)
        self.assertNotIn("restart", failed)
        for bad in ["ALERT_TELEGRAM_TOKEN=short\nALERT_TELEGRAM_CHAT=42\n",
                    "ALERT_TELEGRAM_TOKEN=123456:" + "a" * 34 + "\nALERT_TELEGRAM_CHAT=42\n",
                    good + "ALERT_TELEGRAM_CHAT=-1009",
                    "ALERT_TELEGRAM_TOKEN=123456:" + "a" * 35 + "\nALERT_TELEGRAM_CHAT=me\n",
                    good + "EXTRA=1\n", ""]:
            (self.path / "events").unlink(missing_ok=True)
            (self.path / "alert.env").write_text(bad)
            self.shell(real + "set -e; alerts", failure=True)
            self.assertFalse((self.path / "events").exists())

    def test_the_receiver_is_replaced_alone_and_proved_against_the_running_site(self):
        real = r"""eval "$(sed -n '/^receiver() {/,/^}/p' server-setup.sh)"
put() { event put "$1" "$2"; cat > /dev/null; }
as_site() { event site "$@"; }
"""
        self.shell(real + "set -e; receiver")
        home = str(self.path)
        self.assertEqual((self.path / "events").read_text().splitlines(), [
            f"put 700 {home}/bin/origin-receive.py",
            f"site {home}/bin/origin-receive.py mainnet check",
        ])
        source = Path(__file__).with_name("server-setup.sh").read_text()
        check = source[source.index("if [[ ${1:-} == --check ]]"):source.index("phase=checked")]
        self.assertIn('cmp -s "$home/bin/origin-receive.py" - < origin-receive.py', check)
        self.assertIn("--receiver", source[source.index("main() {"):source.index("run_plan() {")])

    def test_check_covers_the_alert_follower_when_the_stage_has_its_settings(self):
        source = Path(__file__).with_name("server-setup.sh").read_text()
        check = source[source.index("if [[ ${1:-} == --check ]]"):source.index("phase=checked")]
        self.assertIn('if [[ -f $stage/alert.env ]]', check)
        self.assertIn('manager is-active --quiet "kasor-alert@$site.service"', check)
        self.assertIn('cmp -s "$home/bin/kasor-alert.py" - < kasor-alert.py', check)
        self.assertIn('cmp -s "$state/alert.env" - < "$stage/alert.env"', check)
        self.assertIn('"$home/bin/kasor-alert.py" "$site" reach', check)

    def test_beta_drill_guard_and_tunnel_account(self):
        source = Path(__file__).with_name("server-setup.sh").read_text()
        self.assertLess(source.index("$base/beta-drilled"), source.index('run_plan "${2:-}"'))
        self.assertIn("(site=beta; user=kasor-beta; protect_ports check)", source)
        self.assertIn("cloudflared.service -p User --value) == cloudflared", source)
        self.assertIn('mv -T "$old" "$archive/kasor"', source)
        self.assertIn('install -d -m700 -o root -g root "$archive"', source)


if __name__ == "__main__":
    unittest.main()
