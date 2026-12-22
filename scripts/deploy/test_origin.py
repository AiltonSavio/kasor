"""No ports, credentials, network or system services. Real tar, SQLite and links."""
import hashlib
import re
import importlib.util
import io
import json
from contextlib import closing, redirect_stderr, redirect_stdout
import fcntl
import time
import os
from pathlib import Path
import sqlite3
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch, Mock

spec = importlib.util.spec_from_file_location("receiver", Path(__file__).with_name("origin-receive.py"))
receiver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(receiver)
OLD, NEW = "a" * 40, "b" * 40


class Origin(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        home = Path(folder.name)
        self.enterContext(patch.dict(os.environ, HOME=str(home)))
        self.root = home / "beta"
        self.state = home / "state/beta"
        self.old = self.root / "releases" / OLD
        self.old.mkdir(parents=True)
        for file in ("COMMIT", "ENABLED"):
            (self.old / file).write_text(OLD)
        self.live = self.root / "kasor"
        self.live.symlink_to(self.old)
        self.records = self.state / "records"
        self.records.mkdir(parents=True)
        (self.state / "backup").mkdir()
        for file in receiver.FILES:
            db = sqlite3.connect(self.records / file)
            db.execute("create table original (n integer)")
            db.close()
        (self.state / "backup/purchases-devnet-1.sqlite").write_bytes(
            (self.records / receiver.FILES[0]).read_bytes())
        self.original = self.contents()
        self.events = []
        self.installs = []
        self.installed = []
        self.invocation = 1
        self.logs = {}
        self.suppress_enabled = False
        self.failure = None
        self.enterContext(patch.object(receiver, "run", self.run_command))
        self.enterContext(patch.object(receiver, "probe", self.probe))
        self.enterContext(patch.object(receiver, "listening"))
        self.enterContext(patch.object(receiver.time, "sleep"))
        self.running = {}
        self.stopped = set()
        receiver.unit("start", "kasor-beta")
        self.events.clear()

    def contents(self):
        return {p.name: p.read_bytes() for p in self.records.iterdir()}

    def probe(self, host, port, commit, network, version=None):
        self.assertEqual(network, "devnet")
        if port == 3316:
            self.assertEqual(self.contents(), self.original)
        if port == self.failure and commit != OLD and commit != getattr(self, "probe_live", None):
            raise RuntimeError("failed probe")

    def run_command(self, *args, **kwargs):
        if args[0] == "corepack":
            self.assertEqual(args[1], "pnpm@10.24.0")
            if args[2] == "--version":
                return "10.24.0"
            self.installs.append("store first" if "--prefer-offline" in args else "online")
            self.assertEqual([a for a in args[2:] if a != "--prefer-offline"],
                             ["install", "--ignore-scripts", "--frozen-lockfile", "--filter", "./apps/web..."])
            for package in self.installed:
                (Path(kwargs["cwd"]) / "node_modules/.pnpm" / package).mkdir(parents=True)
            return ""
        if args[0] == "journalctl":
            return self.logs[args[-1].split("=")[1]]
        action, name = args[2:4]
        self.events.append((action, name))
        if action == "stop":
            # systemd keeps a stopped unit's last InvocationID.
            self.stopped.add(name)
        if action == "show":
            return self.running.get(name, "")
        if action == "is-active" and name in self.stopped:
            raise subprocess.CalledProcessError(3, args)
        if action == "restart" or (action == "start" and (name in self.stopped or name not in self.running)):
            self.stopped.discard(name)
            self.invocation += 1
            release = self.root / "candidate" if "preflight" in name else self.live
            commit = (release / "COMMIT").read_text().strip()
            mode = "enabled" if "preflight" not in name and (release / "ENABLED").exists() else "held"
            log = '{"msg":"purchases-started","network":"devnet"}'
            self.running[name] = f"{self.invocation:032x}"
            if not (self.suppress_enabled and mode == "enabled"):
                receiver.marker(name).write_text(json.dumps(dict(mode=mode, id=self.running[name],
                                                                commit=commit, at=time.time())))
                log += f'\n{{"msg":"origin-{mode}","commit":"{commit}"}}'
            self.logs[f"{self.invocation:032x}"] = log
            if name == "kasor-preflight@beta":
                root = self.root / "test/records"
            elif self.live.resolve() == self.old:
                return ""
            else:
                root = self.records
            for file in receiver.FILES:
                db = sqlite3.connect(root / file)
                db.execute("create table if not exists migration (n integer)")
                db.close()
            (root / "extra-wal").touch()
        return "active" if action == "is-active" else f"{self.invocation:032x}"

    def send(self, action="deploy", commit=NEW, extra=None, formats=None, release=None):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w:gz") as archive:
            files = [("COMMIT", commit), ("SITE", "beta"), ("apps/web/.next/BUILD_ID", "ok")]
            if formats:
                files.append((receiver.SCHEMAS, json.dumps(formats)))
            for file, content in files:
                item = tarfile.TarInfo(file)
                item.size = len(content)
                archive.addfile(item, io.BytesIO(content.encode()))
            if extra:
                archive.addfile(tarfile.TarInfo(extra))
        data.seek(0)
        with patch.object(sys, "stdin", Mock(buffer=data)):
            receiver.receive("beta", f"{action} beta {commit}" + (f" release {release * 36}" if release else ""))

    def test_export_reads_the_legacy_layout_and_only_the_export_does(self):
        legacy = self.state.parent / "legacy"
        (legacy / "purchase-backups").mkdir(parents=True)
        for file in receiver.FILES:
            shutil.copy(self.records / file, legacy / file)
        shutil.copy(self.records / receiver.FILES[0], legacy / "purchase-backups/purchases-devnet-1.sqlite")
        receiver.copy_for_test(legacy, "devnet", legacy / "out", allow_flat=True)
        self.assertEqual(sorted(p.name for p in (legacy / "out").iterdir()), sorted(receiver.FILES))
        (self.state / "backup").rename(self.state / "purchase-backups")
        with self.assertRaises(ValueError):
            receiver.copy_for_test(self.state, "devnet", self.state / "out")

    def stored(self, digest=None, commit=NEW):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w:gz") as archive:
            for file, content in [("COMMIT", commit), ("SITE", "beta"), ("apps/web/.next/BUILD_ID", "ok")]:
                item = tarfile.TarInfo(file)
                item.size = len(content)
                archive.addfile(item, io.BytesIO(content.encode()))
        release = data.getvalue()
        pointer = f"sha256:{digest or hashlib.sha256(release).hexdigest()}\n".encode()
        asked = []

        def fetch(site, wanted, dest):
            asked.append((site, wanted))
            dest.write_bytes(release)
        with patch.object(receiver, "fetch", fetch), patch.object(sys, "stdin", Mock(buffer=io.BytesIO(pointer))):
            receiver.receive("beta", f"deploy beta {commit}")
        return asked

    def test_a_release_named_by_its_digest_is_fetched_from_storage(self):
        self.assertEqual(self.stored(), [("beta", NEW)])
        self.assertEqual((self.live / "COMMIT").read_text(), NEW)
        self.assertEqual([p.name for p in (self.root / "releases").iterdir() if p.name.endswith(".tar.gz")], [])

    def test_a_stored_release_with_another_digest_is_refused_and_removed(self):
        with self.assertRaises(RuntimeError), redirect_stderr(io.StringIO()):
            self.stored(digest="0" * 64)
        self.assertEqual(self.live.resolve(), self.old)
        self.assertEqual(sorted(p.name for p in (self.root / "releases").iterdir()), [self.old.name])
        self.assertFalse((self.root / "pending").exists())

    def test_timer_and_finish_refuse_wrong_pid(self):
        self.send()
        receiver.receive("beta", f"check beta {NEW} {'1' * 36} beta")
        with patch.object(receiver, "listening", side_effect=RuntimeError("wrong owner")):
            with self.assertRaises(RuntimeError):
                self.send("finish")
            with self.assertRaises(RuntimeError):
                receiver.receive("beta")
        self.assertFalse((self.live / "ENABLED").exists())

    def test_baseline_trial_checks_auth_before_stopping_old_writer(self):
        shutil.copytree(self.records, self.root / "test/records")
        with patch.object(receiver,"authenticated_probe",side_effect=RuntimeError("auth")) as probe:
            with self.assertRaisesRegex(RuntimeError,"auth"):
                receiver.preflight_baseline("beta")
        probe.assert_called_once_with("beta", "kasor-preflight@beta", 3316, OLD)
        self.assertNotIn(("stop","kasor-beta"),self.events)
        self.assertFalse((self.root/"test").exists())

    def test_bad_key_path_prevents_baseline_start(self):
        (self.old / "SITE").write_text("beta")
        receiver.link(self.root / "candidate", self.old)
        shutil.copytree(self.records, self.root / "test/records")
        with patch.dict(os.environ, TOKEN_PACK_ORIGIN="example.org",
                        CC_PARTNER_KEY_FILE=str(self.root / "missing")), patch.object(os, "execlp") as node:
            with self.assertRaises(RuntimeError):
                receiver.serve("beta", True)
            node.assert_not_called()

    def test_preflight_failure_leaves_service_running(self):
        self.failure = 3316
        with self.assertRaisesRegex(RuntimeError, "failed probe"):
            self.send()
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        self.assertEqual(self.contents(), self.original)

    def test_local_failure_rolls_back_both(self):
        self.failure = 3216
        with self.assertRaisesRegex(RuntimeError, "failed probe"):
            self.send()
        self.assertEqual(self.live.resolve(), self.old)
        self.assertEqual(self.contents(), self.original)
        self.assertIn(("start", "kasor-beta"), self.events)
        self.assertFalse((self.root / "pending").exists())

    def test_worker_failure_restores_stopped_snapshot(self):
        self.send()
        self.assertNotEqual(self.contents(), self.original)
        self.assertFalse((self.live / "ENABLED").exists())
        self.send("rollback", "c" * 40)
        self.assertEqual(len(list((self.state / "quarantine").glob("*/records/extra-wal"))), 1)
        self.assertEqual(self.contents(), self.original)
        self.assertEqual(self.live.resolve(), self.old)
        self.assertNotIn("kasor-beta", self.stopped)
        self.assertEqual(json.loads(receiver.marker("kasor-beta").read_text())["mode"], "enabled")

    def test_accept_retry_retention_and_late_rollback(self):
        for char in "bcde":
            self.send(commit=char * 40)
            receiver.receive("beta", f"check beta {char * 40} {'1' * 36} beta")
            self.send("finish", char * 40)
            self.original = self.contents()
        self.assertEqual(len(list((self.root / "releases").iterdir())), 3)
        current = self.live.resolve()
        self.events.clear()
        self.send(commit="e" * 40)
        self.send("rollback", "e" * 40)
        self.assertEqual(self.live.resolve(), current)
        self.assertEqual(self.contents(), self.original)
        self.assertNotIn(("stop", "kasor-beta"), self.events)

    def test_pending_retry_cannot_accept_without_public_check(self):
        self.send()
        self.events.clear()
        self.send()
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        with self.assertRaises(RuntimeError):
            self.send("finish")
        self.assertFalse((self.live / "ENABLED").exists())

    def test_dropped_ssh_rollback_waits_for_switch_lock(self):
        self.send()
        with (self.root / "deploy.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            def release(_seconds):
                fcntl.flock(lock, fcntl.LOCK_UN)
            with patch.object(receiver.time, "sleep", side_effect=release) as wait:
                self.send("rollback", "c" * 40)
            wait.assert_called_once()
        self.assertEqual(self.live.resolve(), self.old)
        self.assertEqual(self.contents(), self.original)

    def test_new_commit_recovers_abandoned_switch(self):
        self.send()
        self.send(commit="c" * 40)
        self.assertEqual((self.live / "COMMIT").read_text(), "c" * 40)
        self.assertEqual((self.root / "pending/old").resolve(), self.old)
        self.assertFalse(any(p.name.startswith(NEW) for p in (self.root / "releases").iterdir()))

    def interrupt_before_link(self):
        pending = self.root / "pending"
        pending.mkdir()
        new = self.root / "releases" / (NEW + "-interrupted")
        new.mkdir()
        (new / "COMMIT").write_text(NEW)
        receiver.link(pending / "old",self.old)
        receiver.link(pending / "new",new)
        (pending / "started").touch()
        receiver.unit("stop","kasor-beta")
        return pending

    def test_reboot_before_relink_keeps_payments_on_old_origin(self):
        pending = self.interrupt_before_link()
        shutil.copytree(self.records,pending / "records")
        receiver.unit("start","kasor-beta")
        db = sqlite3.connect(self.records / "purchases.sqlite")
        db.execute("insert into original values (77)")
        db.commit()
        db.close()
        paid = self.contents()
        self.events.clear()
        self.send("rollback")
        self.assertEqual(self.contents(), paid)
        self.assertNotIn(("stop","kasor-beta"),self.events)
        self.assertFalse((self.state / "quarantine").exists())

    def test_interrupted_snapshot_does_not_replace_any_record(self):
        pending = self.interrupt_before_link()
        (pending / "records").mkdir()
        self.send("rollback")
        self.assertEqual(self.contents(),self.original)
        self.assertIn(("start","kasor-beta"),self.events)

    def test_stopped_before_snapshot_is_started_and_checked(self):
        self.running.clear()
        self.send("rollback")
        self.assertIn(("start", "kasor-beta"),self.events)
        self.assertIn(("is-active", "kasor-beta"),self.events)
        self.assertEqual(self.contents(), self.original)

    def test_timer_only_recovers_expired_pending_under_lock(self):
        self.send()
        receiver.receive("beta")
        self.assertNotEqual(self.live.resolve(),self.old)
        then = time.time() - (receiver.ABANDONED_AFTER - 30)
        os.utime(self.root / "pending/started", (then,then))
        receiver.receive("beta")
        self.assertNotEqual(self.live.resolve(),self.old)
        then = time.time() - (receiver.ABANDONED_AFTER + 1)
        os.utime(self.root / "pending/started", (then,then))
        with (self.root / "deploy.lock").open("a") as lock:
            fcntl.flock(lock,fcntl.LOCK_EX)
            receiver.receive("beta")
            self.assertNotEqual(self.live.resolve(),self.old)
        receiver.receive("beta")
        self.assertEqual(self.live.resolve(),self.old)
        self.assertEqual(self.contents(),self.original)

    def test_a_switch_is_not_abandoned_while_a_slow_publish_may_still_finish(self):
        source = Path(receiver.__file__).read_text()
        limits = dict(re.findall(r'phase\("(\w+)", (\d+)\)', source))
        here = sum(int(limits[name]) for name in ("drain", "snapshot", "held_start"))
        # The publisher's own steps after the switch: storage delete 60, Worker deploy 90, where 30, check 90, finish 210.
        self.assertGreaterEqual(receiver.ABANDONED_AFTER, here + 60 + 90 + 30 + 90 + 210)

    def test_no_enabled_marker_fails_after_restart_without_restoring(self):
        self.send()
        receiver.receive("beta", f"check beta {NEW} {'1' * 36} beta")
        self.suppress_enabled = True
        with self.assertRaises(RuntimeError):
            self.send("finish")
        self.assertIn(("restart","kasor-beta"),self.events)
        self.assertEqual((self.live / "ENABLED").read_text(),NEW)
        held_records=self.contents()
        self.suppress_enabled = False
        receiver.unit("restart", "kasor-beta")
        self.send("rollback")
        self.assertEqual(self.contents(),held_records)
        self.assertEqual((self.live / "COMMIT").read_text(), NEW)

    def test_trial_has_no_webhook_and_uses_disposable_paths(self):
        (self.old / "SITE").write_text("beta")
        receiver.link(self.root / "candidate",self.old)
        shutil.copytree(self.records,self.root / "test/records")
        with patch.dict(os.environ,ALERT_WEBHOOK_URL="unused",TOKEN_PACK_ORIGIN="example.org",
                           SOCIAL_ID_SECRET="s",SOCIAL_DB_FILE="/live/social.sqlite"), \
                patch.object(os,"chdir"),patch.object(os,"execlp"):
            receiver.serve("beta",True)
            self.assertNotIn("ALERT_WEBHOOK_URL",os.environ)
            self.assertEqual(os.environ["KASOR_MODE"],"held")
            for key in ("PURCHASE_DB_FILE","CHECKOUT_DB_FILE","REFERRAL_DB_FILE","ROOMS_DB_FILE","PURCHASE_BACKUP_DIR"):
                self.assertTrue(Path(os.environ[key]).is_relative_to(self.root / "test"))
            self.assertNotIn("SOCIAL_DB_FILE",os.environ)

    def test_rooms_only_on_devnet_and_copy_existing_records(self):
        names = {"ROOMS_DB_FILE": "rooms.sqlite", "FUNDED_ROOMS_DB_FILE": "funded-rooms.sqlite",
                 "BOARD_DB_FILE": "board.sqlite"}
        with patch.dict(os.environ, {key: "/elsewhere/file.sqlite" for key in names}):
            receiver.room_record("mainnet", self.records)
            for key in names:
                self.assertNotIn(key, os.environ)
            receiver.room_record("devnet", self.records)
            for key, name in names.items():
                self.assertEqual(os.environ[key], str(self.records / name))
                with closing(sqlite3.connect(self.records / name)) as db:
                    db.execute("create table kept (id text)")
            receiver.copy_for_test(self.state, "devnet", self.root / "copy")
        # The running server locks the board file: copying it would wait forever.
        self.assertEqual({name: (self.root / "copy" / name).is_file() for name in names.values()},
                         {"rooms.sqlite": True, "funded-rooms.sqlite": True, "board.sqlite": False})

    def test_only_the_enabled_beta_server_gets_the_rooms_key_and_only_a_private_one(self):
        folder = self.state / "private"
        folder.mkdir()
        path = folder / "room-server.json"
        with patch.dict(os.environ, ROOM_SERVER_KEY_FILE="/elsewhere/key.json"):
            receiver.room_key("beta", True)
            self.assertNotIn("ROOM_SERVER_KEY_FILE", os.environ)
            path.write_text("[]")
            path.chmod(0o600)
            for site, enabled, on in (("beta", True, True), ("beta", False, False), ("mainnet", True, False)):
                receiver.room_key(site, enabled)
                self.assertEqual(os.environ.get("ROOM_SERVER_KEY_FILE"), str(path) if on else None)
            path.chmod(0o640)
            with self.assertRaises(RuntimeError):
                receiver.room_key("beta", True)
            path.unlink()
            path.symlink_to(folder / "other.json")
            (folder / "other.json").write_text("[]")
            with self.assertRaises(RuntimeError):
                receiver.room_key("beta", True)

    def test_only_the_enabled_beta_server_runs_pack_splits_and_only_with_a_private_key(self):
        names = ("PACK_SPLIT_SERVER_KEY_FILE", "PACK_SPLIT_RECORDS_FILE", "PACK_SPLIT_LOOKUP_TABLE")
        folder = self.state / "private"
        folder.mkdir()
        path = folder / "split-server.json"
        with patch.dict(os.environ, {name: "/elsewhere/file" for name in names}):
            receiver.split_lane("beta", True, self.records)
            for name in names:
                self.assertNotIn(name, os.environ)
            path.write_text("[]")
            path.chmod(0o600)
            for site, enabled, on in (("beta", True, True), ("beta", False, False), ("mainnet", True, False)):
                receiver.split_lane(site, enabled, self.records)
                self.assertEqual([os.environ.get(name) for name in names],
                                 [str(path), str(self.records / "pack-split.jsonl"), receiver.SPLIT_TABLE]
                                 if on else [None] * 3)
            path.chmod(0o640)
            with self.assertRaises(RuntimeError):
                receiver.split_lane("beta", True, self.records)
            path.unlink()
            path.symlink_to(folder / "other.json")
            (folder / "other.json").write_text("[]")
            with self.assertRaises(RuntimeError):
                receiver.split_lane("beta", True, self.records)

    def test_the_backup_takes_the_split_records_and_no_key(self):
        for name in ("pack-split.jsonl", "pack-split.jsonl.outcomes.jsonl"):
            (self.records / name).write_text("{}\n")
        (self.records / "elsewhere.json").write_text("[]")
        (self.records / "pack-split.jsonl.link").symlink_to(self.records / "elsewhere.json")
        dest = self.root / "copy"
        dest.mkdir()
        receiver.copy_split_records(self.records, dest)
        self.assertEqual(sorted(p.name for p in dest.iterdir()),
                         ["pack-split.jsonl", "pack-split.jsonl.outcomes.jsonl"])

    def test_pulls_are_recorded_only_by_the_enabled_beta_server_in_its_records(self):
        cases = [("beta", True, "s", True), ("beta", False, "s", False), ("mainnet", True, "s", False),
                 ("beta", True, "", False), ("beta", True, "  ", False)]
        for site, enabled, secret, on in cases:
            with patch.dict(os.environ, SOCIAL_ID_SECRET=secret, SOCIAL_DB_FILE="/elsewhere/social.sqlite"):
                receiver.pull_record(site, enabled, self.records)
                if on:
                    self.assertEqual(os.environ["SOCIAL_DB_FILE"], str(self.records / "social.sqlite"))
                    self.assertEqual(os.environ["SOCIAL_ID_SECRET"], secret)
                else:
                    self.assertNotIn("SOCIAL_DB_FILE", os.environ)
                    self.assertNotIn("SOCIAL_ID_SECRET", os.environ)

    def test_a_switch_snapshots_and_restores_the_pull_record_with_the_rest(self):
        (self.records / "social.sqlite").write_text("pulls before")
        (self.records / "social.sqlite-wal").write_text("wal before")
        self.original = self.contents()
        self.send()
        (self.records / "social.sqlite").write_text("pulls written by the new release")
        self.send("rollback")
        self.assertEqual((self.records / "social.sqlite").read_text(), "pulls before")
        self.assertEqual((self.records / "social.sqlite-wal").read_text(), "wal before")

    def test_low_space_fails_before_install(self):
        with patch.object(receiver.shutil,"disk_usage",return_value=Mock(free=0)):
            with self.assertRaises(RuntimeError):
                self.send()
        self.assertNotIn(("stop","kasor-beta"),self.events)

    def test_outage_after_check_does_not_restart_or_block_recovery(self):
        self.send()
        receiver.receive("beta", f"check beta {NEW} {'1' * 36} beta")
        with patch.object(receiver, "probe", side_effect=RuntimeError("outage")):
            self.send("finish")
            with self.assertRaisesRegex(RuntimeError, "outage"):
                self.send("report")
            self.logs.clear()
            self.send("rollback")
            self.send()
            receiver.receive("beta")
        self.assertFalse((self.root / "pending").exists())
        self.assertEqual(self.events.count(("restart", "kasor-beta")), 1)

    def test_rollback_during_outage_without_journal(self):
        self.send()
        self.logs.clear()
        with patch.object(receiver, "probe", side_effect=RuntimeError("outage")):
            self.send("rollback")
            self.send(commit=OLD)
        self.assertFalse((self.root / "pending").exists())
        self.assertEqual(self.live.resolve(), self.old)

    def test_wrong_run_is_never_accepted(self):
        self.running["kasor-beta"] = "9" * 32
        with self.assertRaises(RuntimeError):
            self.send(commit=OLD)

    def test_phases_and_held_stock(self):
        with redirect_stderr(io.StringIO()) as log:
            self.send()
            pulls = dict(SOCIAL_ID_SECRET="s", SOCIAL_DB_FILE="/elsewhere/social.sqlite")
            with patch.dict(os.environ, PACK_STOCK_FILE="stock", TOKEN_PACK_ORIGIN="example.org", **pulls), \
                    patch.object(os, "chdir"), patch.object(os, "execlp"):
                receiver.serve("beta", False)
                self.assertEqual(Path(os.environ["PACK_STOCK_FILE"]).parent, self.root / "held")
                self.assertTrue((self.root / "held").is_dir())
                self.assertNotIn("SOCIAL_DB_FILE", os.environ)
            receiver.receive("beta", f"check beta {NEW} {'1' * 36} beta")
            self.send("finish")
            with patch.dict(os.environ, TOKEN_PACK_ORIGIN="example.org", **pulls), \
                    patch.object(os, "chdir"), patch.object(os, "execlp"):
                receiver.serve("beta", False)
                self.assertEqual(os.environ["SOCIAL_DB_FILE"], str(self.records / "social.sqlite"))
            self.send("report")
        self.assertFalse((self.root / "held").exists())
        for name in "lock receive install copy_test preflight before_stop drain snapshot held_start worker_switch public enabled_local refused external_monitor".split():
            self.assertRegex(log.getvalue(), rf"phase {name} [0-9]+\.[0-9]+s")

    def test_backup_only_skips_live_held_and_never_uploads_quarantine(self):
        config = self.root.parent / ".config"
        config.mkdir()
        (config / "backup.conf").touch(mode=0o600)
        (self.state / "backup/accepted.jsonl").touch()
        (self.state / "quarantine").mkdir()
        (self.state / "quarantine/secret").touch()
        def upload(cmd, **kwargs):
            self.assertEqual(set(p.name for p in cmd[-2].iterdir()), {*receiver.FILES, "accepted.jsonl"})
            self.assertTrue(cmd[-1].startswith("r2:kasor-beta-backups/beta/"))
            self.assertEqual(set(kwargs["env"]), {"HOME"})
        with patch.object(receiver.subprocess, "run", side_effect=upload) as copy:
            self.send()
            receiver.backup("beta")
            copy.assert_not_called()
            (self.live / "ENABLED").write_text(NEW)
            receiver.backup("beta")
            copy.assert_called_once()
            receiver.link(self.live, self.old)
            receiver.backup("beta")
            self.assertEqual(copy.call_count, 2)

    def test_quarantine_limit(self):
        for i in range(4):
            self.send()
            self.send("rollback")
        self.assertEqual(len(list((self.state / "quarantine").glob("*/records"))), 3)

    def test_slow_prepare_aborts_before_stop(self):
        actual = time.monotonic
        def clock():
            return actual() + (1201 if ("start", "kasor-preflight@beta") in self.events else 0)
        with patch.object(receiver.time, "monotonic", clock), self.assertRaises(RuntimeError):
            self.send()
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        self.assertFalse((self.root / "pending").exists())

    def test_same_inputs_different_commit(self):
        (self.old / "INPUTS").write_text("1" * 64)
        original = receiver.unpack
        def unpack(path, *args):
            original(path, *args)
            (path / "INPUTS").write_text("1" * 64)
        with patch.object(receiver, "unpack", unpack), patch.object(receiver, "install") as install:
            self.send()
            install.assert_not_called()
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        self.assertEqual(self.live.resolve(), self.old)

    def ship(self, letter, worker, formats={"purchases.sqlite": 2}):
        """One accepted release: deployed, checked on its Worker version, finished."""
        self.send(commit=letter * 40, formats=formats)
        self.accept_on(letter, worker)

    def accept_on(self, letter, worker):
        receiver.receive("beta", f"check beta {letter * 40} {worker * 36} beta")
        self.send("finish", letter * 40)
        self.original = self.contents()

    def pay(self):
        db = sqlite3.connect(self.records / receiver.FILES[0])
        db.execute("create table payment (n integer)")
        db.close()
        (self.state / "backup/purchases-devnet-1.sqlite").write_bytes((self.records / receiver.FILES[0]).read_bytes())
        self.original = self.contents()

    def paid(self):
        db = sqlite3.connect(self.records / receiver.FILES[0])
        try:
            return bool(db.execute("select 1 from sqlite_master where name = 'payment'").fetchall())
        finally:
            db.close()

    def ask(self, command):
        out = io.StringIO()
        with redirect_stdout(out), patch.object(sys, "stdin", Mock(buffer=io.BytesIO())):
            receiver.receive("beta", command)
        return out.getvalue().strip()

    def journal(self):
        return [json.loads(line) for line in (self.root / receiver.SERVED).read_text().splitlines()]

    def test_going_back_puts_the_previous_release_on_todays_records(self):
        self.ship("b", "1")
        kept = self.live.resolve()
        (kept / "node_modules").mkdir()
        (kept / "apps/web/.next/cache").mkdir()
        self.ship("c", "2")
        self.pay()
        self.assertEqual(self.ask(f"previous beta {'c' * 40}"), f"{'b' * 40} {'1' * 36} {'2' * 36}")
        self.assertNotIn(("stop", "kasor-beta"), self.events[-3:])
        self.assertEqual(self.ask(f"back beta {'b' * 40}"), "")
        back = self.live.resolve()
        self.assertNotEqual(back, kept)
        self.assertEqual((back / "COMMIT").read_text(), "b" * 40)
        # A candidate like any other: held until the public check, with a fresh install and no old cache.
        self.assertFalse((back / "ENABLED").exists())
        self.assertFalse((back / "node_modules").exists() or (back / "apps/web/.next/cache").exists())
        self.assertEqual(json.loads(receiver.marker("kasor-beta").read_text())["mode"], "held")
        self.accept_on("b", "1")
        self.assertTrue(self.paid())
        self.assertEqual((back / "ENABLED").read_text(), "b" * 40)
        lines = self.journal()
        self.assertEqual([(line["commit"][0], line["worker"][0]) for line in lines], [("b", "1"), ("c", "2"), ("b", "1")])
        self.assertEqual(lines[-1]["withdraws"], ["c" * 40, "2" * 36])
        # The folder it copied from is gone; the release it left is kept, and never gone back to.
        self.assertFalse(kept.exists())
        self.assertEqual(sorted(p.name[:1] for p in (self.root / "releases").iterdir()), ["a", "b", "c"])
        with self.assertRaisesRegex(receiver.Refused, "no earlier release is recorded"):
            self.ask(f"previous beta {'b' * 40}")

    def test_a_second_step_back_skips_the_withdrawn_release(self):
        for letter, worker in ("b", "1"), ("c", "2"), ("d", "3"):
            self.ship(letter, worker)
        self.ask(f"back beta {'c' * 40}")
        self.accept_on("c", "2")
        self.assertEqual(self.ask(f"previous beta {'c' * 40}"), f"{'b' * 40} {'1' * 36} {'2' * 36}")

    def test_a_changed_record_schema_refuses_and_names_the_release_before_anything_stops(self):
        self.ship("b", "1")
        self.ship("c", "2", formats={"purchases.sqlite": 3, "new.sqlite": 1})
        self.events.clear()
        for command in f"previous beta {'c' * 40}", f"back beta {'b' * 40}":
            with self.assertRaisesRegex(receiver.Refused, f"release {'c' * 40} changed purchases.sqlite from "
                                        f"schema 2 to 3: {'b' * 40} cannot open today's records. Go forward: revert"):
                self.ask(command)
        self.assertEqual([event for event in self.events if event[0] in ("stop", "start", "restart")], [])
        self.assertEqual(self.contents(), self.original)

    def test_a_file_only_the_newer_release_opens_does_not_refuse(self):
        self.ship("b", "1")
        self.ship("c", "2", formats={"purchases.sqlite": 2, "new.sqlite": 1})
        self.assertTrue(self.ask(f"previous beta {'c' * 40}").startswith("b" * 40))

    def test_a_release_without_its_record_schema_versions_refuses(self):
        self.ship("b", "1", formats=None)
        self.ship("c", "2")
        with self.assertRaisesRegex(receiver.Refused, f"release {'b' * 40} was built before"):
            self.ask(f"previous beta {'c' * 40}")

    def test_going_back_refuses_when_another_release_is_live_or_none_was_recorded(self):
        with self.assertRaisesRegex(receiver.Refused, "no record of accepting the live release"):
            self.ask(f"previous beta {OLD}")
        self.ship("b", "1")
        with self.assertRaisesRegex(receiver.Refused, "no earlier release is recorded"):
            self.ask(f"previous beta {'b' * 40}")
        self.ship("c", "2")
        with self.assertRaisesRegex(receiver.Refused, f"the live release is {'c' * 40}, not {'b' * 40}"):
            self.ask(f"previous beta {'b' * 40}")
        with self.assertRaises(RuntimeError):
            self.ask(f"back beta {'d' * 40}")
        self.send(commit="d" * 40)
        with self.assertRaisesRegex(receiver.Refused, "a switch is pending"):
            self.ask(f"previous beta {'d' * 40}")
        self.assertTrue((self.root / "pending").exists())

    def test_a_release_no_longer_kept_refuses(self):
        self.ship("b", "1")
        self.ship("c", "2")
        shutil.rmtree(next(p for p in (self.root / "releases").iterdir() if p.name.startswith("b")))
        with self.assertRaisesRegex(receiver.Refused, f"release {'b' * 40} is no longer kept"):
            self.ask(f"previous beta {'c' * 40}")

    def test_a_worker_only_step_back_stops_nothing(self):
        self.ship("b", "1")
        self.accept_on("b", "2")
        self.assertEqual(self.ask(f"previous beta {'b' * 40}"), f"{'b' * 40} {'1' * 36} {'2' * 36}")
        self.events.clear()
        self.assertEqual(self.ask(f"back beta {'b' * 40}"), "unchanged " + "b" * 40)
        self.accept_on("b", "1")
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        self.assertEqual(self.journal()[-1]["withdraws"], [self.journal()[-2]["commit"], self.journal()[-2]["worker"]])

    def test_a_release_that_cannot_run_on_todays_records_is_never_started_live(self):
        self.ship("b", "1")
        self.ship("c", "2")
        self.pay()
        current = self.live.resolve()
        self.events.clear()
        self.failure = 3316
        with self.assertRaisesRegex(RuntimeError, "failed probe"):
            self.ask(f"back beta {'b' * 40}")
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        self.assertEqual(self.live.resolve(), current)
        self.assertEqual(self.contents(), self.original)

    def test_a_failed_switch_back_leaves_the_live_release_with_every_payment(self):
        self.ship("b", "1")
        self.ship("c", "2")
        self.pay()
        current = self.live.resolve()
        self.failure = 3216
        self.probe_live = "c" * 40
        with self.assertRaisesRegex(RuntimeError, "failed probe"):
            self.ask(f"back beta {'b' * 40}")
        self.assertEqual(self.live.resolve(), current)
        self.assertTrue(self.paid())
        self.assertEqual(json.loads(receiver.marker("kasor-beta").read_text())["mode"], "enabled")
        self.assertEqual(len(self.journal()), 2)
        self.assertEqual(sorted(p.name[:1] for p in (self.root / "releases").iterdir()), ["a", "b", "c"])

    def test_an_accept_that_finish_never_saw_still_withdraws_the_release_left(self):
        self.ship("b", "1")
        self.ship("c", "2")
        self.ask(f"back beta {'b' * 40}")
        receiver.receive("beta", f"check beta {'b' * 40} {'1' * 36} beta")
        self.suppress_enabled = True
        with self.assertRaises(RuntimeError):
            self.send("finish", "b" * 40)
        self.assertEqual(self.journal()[-1]["withdraws"], [self.journal()[-2]["commit"], self.journal()[-2]["worker"]])
        self.suppress_enabled = False
        self.stopped.add("kasor-beta")
        self.assertEqual(self.ask(f"rollback beta {'b' * 40}"), "accepted")
        self.assertEqual(len(self.journal()), 3)
        self.assertEqual(self.journal()[-1]["withdraws"], [self.journal()[-2]["commit"], self.journal()[-2]["worker"]])
        with self.assertRaisesRegex(receiver.Refused, "no earlier release is recorded"):
            self.ask(f"previous beta {'b' * 40}")

    def test_a_journal_that_cannot_be_written_never_fails_an_accepted_release(self):
        self.ship("b", "1")
        said = io.StringIO()
        with patch.object(receiver, "note_served", side_effect=OSError), redirect_stderr(said):
            self.ship("c", "2")
        self.assertIn("accepted release not recorded (OSError)", said.getvalue())
        self.assertEqual((self.live / "ENABLED").read_text(), "c" * 40)
        with self.assertRaisesRegex(receiver.Refused, "no record of accepting the live release"):
            self.ask(f"previous beta {'c' * 40}")

    def test_a_release_gone_back_from_is_never_chosen_again_however_often_it_was_live(self):
        for letter, worker in ("b", "1"), ("c", "2"), ("d", "3"):
            self.ship(letter, worker)
        for letter, worker in ("c", "2"), ("b", "1"):
            self.ask(f"back beta {letter * 40}")
            self.accept_on(letter, worker)
        # c was live twice: when it was deployed and when it was gone back to. Leaving it withdraws both.
        self.assertTrue(any(p.name.startswith("c") for p in (self.root / "releases").iterdir()))
        with self.assertRaisesRegex(receiver.Refused, "no earlier release is recorded"):
            self.ask(f"previous beta {'b' * 40}")

    def test_after_going_back_a_deploy_is_refused_until_the_hold_is_released(self):
        self.ship("b", "1")
        self.ship("c", "2")
        self.ask(f"back beta {'b' * 40}")
        self.accept_on("b", "1")
        self.events.clear()
        with self.assertRaisesRegex(receiver.Refused, f"release {'c' * 40} on Worker {'2' * 36} was withdrawn by going back"):
            self.send(commit="d" * 40)
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        self.assertFalse((self.root / "pending").exists())
        # The same commit again is the plainest case: a rerun of the withdrawn release's own deploy.
        with self.assertRaises(receiver.Refused):
            self.send(commit="c" * 40)
        # The release names the hold it ends, by the withdrawn Worker version the refusal gave.
        with self.assertRaisesRegex(receiver.Refused, f"on Worker {'2' * 36} was withdrawn .* release hold {'2' * 36}"):
            self.send(commit="d" * 40, release="9")
        # Releasing the hold never lets the withdrawn commit itself back in.
        with self.assertRaisesRegex(receiver.Refused, "is the release that was withdrawn"):
            self.send(commit="c" * 40, release="2")
        self.assertFalse((self.root / "pending").exists())
        self.send("deploy", "d" * 40, formats={"purchases.sqlite": 2}, release="2")
        self.accept_on("d", "4")
        self.assertEqual(self.live.resolve().name[:1], "d")
        self.send(commit="e" * 40, formats={"purchases.sqlite": 2})
        self.accept_on("e", "5")

    def test_a_rerun_of_the_run_that_released_one_hold_does_not_release_the_next(self):
        self.ship("b", "1")
        self.ship("c", "2")
        self.ask(f"back beta {'b' * 40}")
        self.accept_on("b", "1")
        self.send("deploy", "d" * 40, formats={"purchases.sqlite": 2}, release="2")
        self.accept_on("d", "4")
        # The fix broke too: gone back from it. The old run, run again, still says "release 2" for commit d.
        self.ask(f"back beta {'b' * 40}")
        self.accept_on("b", "1")
        self.events.clear()
        with self.assertRaises(receiver.Refused):
            self.send("deploy", "d" * 40, release="2")
        with self.assertRaisesRegex(receiver.Refused, f"release hold {'4' * 36}"):
            self.send("deploy", "e" * 40, release="2")
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        self.assertEqual(self.live.resolve().name[:1], "b")

    def test_a_worker_only_step_back_holds_the_next_deploy_too(self):
        self.ship("b", "1")
        self.accept_on("b", "2")
        self.ask(f"back beta {'b' * 40}")
        self.accept_on("b", "1")
        # The origin commit is still the live, good one: what was withdrawn is said by its Worker version.
        with self.assertRaisesRegex(receiver.Refused, f"release {'b' * 40} on Worker {'2' * 36} was withdrawn by going back"):
            self.send(commit="d" * 40)

    def test_a_journal_in_another_shape_refuses_going_back_and_holds_nothing(self):
        self.ship("b", "1")
        self.ship("c", "2")
        lines = self.journal()
        lines[-1]["withdraws"] = 3.0
        (self.root / receiver.SERVED).write_text("".join(json.dumps(line) + "\n" for line in lines))
        with self.assertRaisesRegex(receiver.Refused, "cannot be read"):
            self.ask(f"previous beta {'c' * 40}")
        self.send(commit="d" * 40)

    def test_a_dead_origin_with_stale_backups_is_proven_on_its_own_stopped_records(self):
        self.ship("b", "1")
        self.ship("c", "2")
        self.pay()
        old = time.time() - 7200
        os.utime(self.state / "backup/purchases-devnet-1.sqlite", (old, old))
        # Still running, a stale backup means the live file cannot be read safely: refuse, as a deploy always has.
        with self.assertRaises(RuntimeError):
            self.ask(f"back beta {'b' * 40}")
        self.assertEqual(self.live.resolve().name[:1], "c")
        self.stopped.add("kasor-beta")
        self.ask(f"back beta {'b' * 40}")
        self.accept_on("b", "1")
        self.assertTrue(self.paid())
        self.assertEqual(json.loads(receiver.marker("kasor-beta").read_text())["mode"], "enabled")

    def test_going_back_installs_from_the_servers_store_and_ends_with_the_same_packages(self):
        self.installed = ["next@1", "@img+sharp-linux-x64@1"]
        self.ship("b", "1")
        self.ship("c", "2")
        self.installs.clear()
        self.ask(f"back beta {'b' * 40}")
        self.assertEqual(self.installs, ["store first"])
        self.send("rollback", "b" * 40)
        # An optional package the store lost is skipped without an error. The candidate must hold what the kept
        # release holds, or it is not that release.
        self.installed = ["next@1"]
        self.events.clear()
        with self.assertRaises(RuntimeError):
            self.ask(f"back beta {'b' * 40}")
        self.assertNotIn(("stop", "kasor-beta"), self.events)
        self.assertEqual(self.live.resolve().name[:1], "c")
        self.installs.clear()
        self.send(commit="d" * 40)
        self.assertEqual(self.installs, ["online"])

    def test_the_server_says_which_worker_it_last_accepted_for_the_live_release(self):
        self.ship("b", "1")
        self.assertEqual(self.ask(f"served beta {'b' * 40}"), "1" * 36)
        with self.assertRaises(RuntimeError):
            self.ask(f"served beta {'c' * 40}")

    def test_bad_input(self):
        for command in [f"deploy mainnet {NEW}", f"deploy beta {NEW};", "deploy beta ../"]:
            with self.assertRaises(RuntimeError):
                receiver.receive("beta", command)
        for extra in ["../outside", "node_modules/a", "ENABLED"]:
            with self.assertRaises((RuntimeError, tarfile.FilterError)):
                self.send(extra=extra)
        self.assertNotIn(("stop","kasor-beta"), self.events)


class PurchaseCheck(unittest.TestCase):
    def test_only_its_own_exact_command_for_this_site_is_a_request(self):
        self.assertEqual(receiver.purchase_check_request("mainnet", f"purchase-check mainnet {NEW}"), (NEW, False))
        self.assertEqual(receiver.purchase_check_request("mainnet", f"purchase-check mainnet {NEW} forced"),
                         (NEW, True))
        for other in (f"deploy mainnet {NEW}", f"purchase-check mainnet {NEW} --site x",
                      f"purchase-check mainnet {NEW};id", "purchase-check mainnet main"):
            self.assertIsNone(receiver.purchase_check_request("mainnet", other))
        with self.assertRaises(RuntimeError):
            receiver.purchase_check_request("beta", f"purchase-check mainnet {NEW}")

    def test_it_runs_as_one_named_unit_whose_lines_stay_in_the_journal(self):
        command = receiver.purchase_check_unit("mainnet", NEW, True)
        self.assertEqual(command[:2], ["systemd-run", "--user"])
        self.assertIn("kasor-purchase-check-mainnet", command)
        self.assertNotIn("SuccessExitStatus=1", command)  # a crash exits 1 too, and must fail the unit
        self.assertNotIn("--pipe", command)  # its lines go to the journal, where the alert follower reads them
        self.assertEqual(command[-4:], ["mainnet", "purchase-check", NEW, "forced"])
        self.assertEqual(receiver.purchase_check_unit("mainnet", NEW, False)[-3:], ["mainnet", "purchase-check", NEW])

    def test_it_checks_the_public_site_from_the_live_release_with_no_setting_of_the_server(self):
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder)
            web = home / "mainnet/releases" / OLD / "apps/web"
            web.mkdir(parents=True)
            (home / "mainnet/kasor").symlink_to(home / "mainnet/releases" / OLD)
            with patch.dict(os.environ, HOME=folder):
                self.assertFalse(receiver.has_purchase_check("mainnet"))  # a release from before the check
                (web / "scripts").mkdir()
                (web / "scripts/purchase-check.ts").touch()
                self.assertTrue(receiver.has_purchase_check("mainnet"))
            environment = {"HOME": folder, "PATH": "/usr/bin", "CC_PARTNER_KEY": "secret"}
            with patch.dict(os.environ, environment, clear=True), patch.object(receiver.os, "chdir") as chdir, \
                    patch.object(receiver.os, "execvpe") as execute:
                receiver.purchase_check("mainnet", NEW, True)
            chdir.assert_called_once_with(web)
            program, arguments, given = execute.call_args.args
            self.assertEqual(program, "node")
            self.assertEqual(arguments[1:], ["node_modules/tsx/dist/cli.mjs", "scripts/purchase-check.ts",
                                             "--site", "https://kasor.app", "--journal"])
            self.assertEqual(given, {"HOME": folder, "PATH": "/usr/bin", "KASOR_COMMIT": NEW,
                                     "PURCHASE_CHECK_FORCE_FAIL": "1"})


FAKE_TELEGRAM = "123456789:" + "T" * 35
FAKE_DISCORD = "M" * 26 + ".Gabcde." + "x" * 38


class BotSettings(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        self.enterContext(patch.dict(os.environ, HOME=str(self.home)))
        self.state = self.home / "state/beta"
        self.state.mkdir(parents=True)

    def write(self, text):
        out = io.StringIO()
        with patch.object(sys, "stdin", Mock(buffer=io.BytesIO(text.encode()))), redirect_stdout(out):
            receiver.bots("beta")
        return out.getvalue()

    def test_only_its_own_exact_command_for_this_site_is_a_request(self):
        self.assertTrue(receiver.bots_request("beta", f"bots beta {NEW}"))
        for other in (f"bots beta {NEW};id", f"bots beta {NEW} x", "bots beta main", f"deploy beta {NEW}"):
            self.assertFalse(receiver.bots_request("beta", other))
        with self.assertRaises(RuntimeError):
            receiver.bots_request("beta", f"bots mainnet {NEW}")

    def test_the_settings_are_written_whole_and_private_and_a_change_replaces_them(self):
        first = f"TELEGRAM_BOT=off\nTELEGRAM_BOT_TOKEN={FAKE_TELEGRAM}\nDISCORD_BOT=off\nDISCORD_BOT_TOKEN={FAKE_DISCORD}\n"
        self.write(first)
        written = self.state / "bots.env"
        self.assertEqual(written.read_text(), first)
        self.assertEqual(written.stat().st_mode & 0o777, 0o600)
        # Private from its first byte, whatever the process's umask.
        os.umask(0o022)
        try:
            with patch.object(os, "chmod", side_effect=AssertionError("chmod after create")):
                self.write(first)
        finally:
            os.umask(0o077)
        self.assertEqual(written.stat().st_mode & 0o777, 0o600)
        # No release, live or pending, is read or needed: a deploy whose release is unchanged still lands the change.
        self.write("TELEGRAM_BOT=on\r\n\n" + f"TELEGRAM_BOT_TOKEN={FAKE_TELEGRAM}\n")
        self.assertEqual(written.read_text(), f"TELEGRAM_BOT=on\nTELEGRAM_BOT_TOKEN={FAKE_TELEGRAM}\n")
        self.write("")
        self.assertEqual(written.read_text(), "")
        self.assertEqual(sorted(p.name for p in self.state.iterdir()), ["bots.env"])

    def test_anything_else_is_refused_and_nothing_is_written_or_said(self):
        (self.state / "bots.env").write_text("kept\n")
        for text in (f"TELEGRAM_BOT=yes\n", f"PATH=/tmp\n", f"TELEGRAM_BOT_TOKEN={FAKE_TELEGRAM} x\n",
                     f"DISCORD_BOT_TOKEN={FAKE_TELEGRAM}\n", "TELEGRAM_BOT=on\nTELEGRAM_BOT=off\n",
                     f"export TELEGRAM_BOT_TOKEN={FAKE_TELEGRAM}\n", "TELEGRAM_BOT=on\n" * 300,
                     f"TELEGRAM_BOT_TOKEN='{FAKE_TELEGRAM}'\n", "TELEGRAM_BOT=\u00f6n\n"):
            out, err = io.StringIO(), io.StringIO()
            with self.assertRaises(RuntimeError), redirect_stderr(err):
                self.assertEqual(self.write(text), "")
            self.assertNotIn(FAKE_TELEGRAM, out.getvalue() + err.getvalue())
        self.assertEqual((self.state / "bots.env").read_text(), "kept\n")
        self.assertEqual(sorted(p.name for p in self.state.iterdir()), ["bots.env"])

    def test_only_the_enabled_live_server_is_told_where_the_settings_are(self):
        for enabled in (True, False):
            with patch.dict(os.environ, BOTS_FILE="/elsewhere", BOTS_OFF_FILE="/elsewhere.off"):
                receiver.bot_settings("beta", enabled)
                if enabled:
                    self.assertEqual(os.environ["BOTS_FILE"], str(self.state / "bots.env"))
                    self.assertEqual(os.environ["BOTS_OFF_FILE"], str(self.state / "bots.off"))
                else:
                    self.assertNotIn("BOTS_FILE", os.environ)
                    self.assertNotIn("BOTS_OFF_FILE", os.environ)


class Probes(unittest.TestCase):
    def test_listener_inode_must_belong_to_main_pid(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(receiver,"run",return_value="42"):
            proc = Path(tmp)
            (proc/"net").mkdir()
            (proc/"42/fd").mkdir(parents=True)
            (proc/"net/tcp").write_text(f"header\n0: 0100007F:{3217:04X} remote 0A x x x x x 555\n")
            (proc/"net/tcp6").write_text("header\n")
            (proc/"42/fd/4").symlink_to("socket:[777]")
            with self.assertRaises(RuntimeError):
                receiver.listening("kasor-mainnet",3217,proc)
            (proc/"42/fd/5").symlink_to("socket:[555]")
            receiver.listening("kasor-mainnet",3217,proc)

    def test_rejects_another_listener_on_any_address(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(receiver,"run",return_value="42"):
            proc = Path(tmp)
            (proc/"net").mkdir()
            (proc/"42/fd").mkdir(parents=True)
            (proc/"42/fd/5").symlink_to("socket:[555]")
            live = f"header\n0: 0100007F:{3217:04X} remote 0A x x x x x 555\n"
            for table, address in [("tcp6", "0"*24+"01000000"), ("tcp6", "0"*32),
                                   ("tcp", "00000000"), ("tcp", "0200007F"), ("tcp","0100007F")]:
                with self.subTest(address=address):
                    (proc/"net/tcp").write_text(live)
                    (proc/"net/tcp6").write_text("header\n")
                    with (proc/"net"/table).open("a") as file:
                        file.write(f"1: {address}:{3217:04X} remote 0A x x x x x 777\n")
                    with self.assertRaises(RuntimeError):
                        receiver.listening("kasor-mainnet",3217,proc)

    def test_authentication_format_and_probe(self):
        key = "a" * 64
        for bad in ["","x",key+",",",".join([key]*3),key+"\nORIGIN_SHARED_SECRET="+key]:
            with self.assertRaises(RuntimeError):
                receiver.secrets_for_probe("ORIGIN_SHARED_SECRET="+bad)
        with patch.object(Path, "read_text",return_value="ORIGIN_SHARED_SECRET="+key), \
             patch.object(receiver,"listening"), patch.object(receiver.http.client,"HTTPConnection") as http:
            response=http.return_value.getresponse.return_value
            response.status=403
            with self.assertRaises(RuntimeError):
                receiver.authenticated_probe("beta","kasor-beta",3216,OLD)
            http.return_value.request.assert_called_with("HEAD","/_kasor-ready",headers={"x-kasor-origin-auth":key})
            response.status=204
            response.getheader.return_value=OLD
            receiver.authenticated_probe("beta","kasor-beta",3216,OLD)

    def test_private_socket_uses_local_http_authority(self):
        with patch.object(receiver, "LocalProbe") as http:
            response = Mock(status=400)
            response.getheader.return_value = NEW
            conn = http.return_value
            conn.getresponse.side_effect = [Mock(status=200), Mock(status=200), response]
            receiver.probe("private.sock", 3216, NEW, "devnet")
            for call in conn.request.call_args_list:
                headers = call.kwargs.get("headers") or call.args[-1]
                self.assertEqual(headers["Host"], "127.0.0.1:3216")

    def test_retry_and_require_identity(self):
        version = "1" * 36
        with patch.object(receiver.http.client, "HTTPSConnection") as http, patch.object(receiver.time, "sleep"):
            conn = http.return_value
            response = Mock(status=400)
            response.getheader.side_effect = {"x-kasor-version": version, "x-kasor-network": "devnet",
                                              "x-kasor-origin": NEW}.get
            conn.getresponse.side_effect = [Mock(status=200), Mock(status=503), Mock(status=200), response]
            receiver.probe("example.org", 443, NEW, "devnet", version)
            conn.request.assert_called_with("POST", "/api/cc/generatePack", b"x", {"Content-Type": "application/json"})
            conn.getresponse.side_effect = [Mock(status=200), Mock(status=200)] + [response] * 8
            with self.assertRaises(RuntimeError):
                receiver.probe("example.org", 443, OLD, "devnet", version)


if __name__ == "__main__":
    unittest.main()
