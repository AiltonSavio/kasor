"""No network, journal or credentials: entries are plain dictionaries and the sender is a list."""
import http.client
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("alert", Path(__file__).with_name("kasor-alert.py"))
alert = importlib.util.module_from_spec(spec)
spec.loader.exec_module(alert)

UNVERIFIED = {"level": "error", "msg": "checkout-settlement-unverified", "session": "s1", "kind": "sale",
              "signature": "sig1", "reason": "proof read failed"}
KEY = "checkout-settlement-unverified:s1|sale|sig1"


CHECK = {"level": "error", "msg": "purchase-check-failed", "commit": "c1", "path": "Pay a $25 Pack with USDC",
         "step": "the Pack payment", "words": "Not enough USDC.", "failures": 2}


def check(line, site="mainnet"):
    return json.dumps({"_SYSTEMD_USER_UNIT": f"kasor-purchase-check-{site}.service", "MESSAGE": json.dumps(line)})


def origin(line, site="mainnet", cursor=None):
    return json.dumps({"_SYSTEMD_USER_UNIT": f"kasor-{site}.service", "MESSAGE": json.dumps(line),
                       **({"__CURSOR": cursor} if cursor else {})})


class Alert(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "seen.json"
        self.sent = []
        self.clock = 1000.0
        self.answer = True
        self.start()

    def start(self, site="mainnet"):
        def send(text):
            if isinstance(self.answer, Exception):
                raise self.answer
            if self.answer:
                self.sent.append(text)
            return self.answer
        self.follower = alert.Follower(site, alert.Record(self.path), send, now=lambda: self.clock)

    def feed(self, lines):
        for line in lines:
            self.follower.read(line)
            self.follower.settle()

    def test_an_unverified_settlement_is_sent_once_with_its_facts(self):
        self.feed([origin(UNVERIFIED), origin(UNVERIFIED)])
        self.assertEqual(len(self.sent), 1)
        for words in ("kasor.app:", "checked by hand", "session: s1", "kind: sale", "signature: sig1",
                      "reason: proof read failed"):
            self.assertIn(words, self.sent[0])

    def test_a_payment_released_while_unresolved_is_sent_once_for_its_purchase(self):
        released = {"level": "error", "msg": "purchase-alert", "event": "released-unresolved", "purchase": "p1",
                    "wallet": "AnaWallet", "signature": "pay1", "by": "written-off"}
        overdue = {"level": "error", "msg": "purchase-alert", "event": "paid-overdue", "purchase": "p1",
                   "signature": "pay1"}
        self.feed([origin(overdue), origin(overdue), origin(released), origin(released)])
        self.assertEqual(len(self.sent), 2)
        for words in ("kasor.app:", "not opened", "purchase: p1", "signature: pay1"):
            self.assertIn(words, self.sent[0])
        for words in ("kasor.app:", "written off", "purchase: p1", "wallet: AnaWallet", "signature: pay1"):
            self.assertIn(words, self.sent[1])

    def test_a_refund_that_is_not_proven_and_one_that_never_came_are_each_sent_once(self):
        unproven = {"level": "error", "msg": "purchase-alert", "event": "refund-unproven", "purchase": "p1",
                    "signature": "pay1", "refund": "ref1", "why": "the buyer signed it"}
        missing = {"level": "error", "msg": "purchase-alert", "event": "refund-missing", "purchase": "p2",
                   "signature": "pay2"}
        found = {"level": "error", "msg": "purchase-alert", "event": "refund-found", "purchase": "p3",
                 "signature": "pay3", "refund": "ref3"}
        self.feed([origin(unproven), origin(unproven), origin(missing), origin(missing), origin(found), origin(found)])
        self.assertEqual(len(self.sent), 3)
        for words in ("kasor.app:", "report only", "purchase: p3", "refund: ref3"):
            self.assertIn(words, self.sent[2])
        for words in ("kasor.app:", "does not prove", "purchase: p1", "refund: ref1", "why: the buyer signed it"):
            self.assertIn(words, self.sent[0])
        for words in ("kasor.app:", "a day after it was due", "purchase: p2", "signature: pay2"):
            self.assertIn(words, self.sent[1])

    def test_other_purchase_alerts_are_not_sent(self):
        self.feed([origin({"level": "error", "msg": "purchase-alert", "event": "lane-late", "lane": "open"})])
        self.assertEqual(self.sent, [])

    def test_a_replayed_line_is_not_sent_again_after_a_restart_but_another_sale_is(self):
        self.feed([origin(UNVERIFIED)])
        self.start()
        self.feed([origin(UNVERIFIED), origin({**UNVERIFIED, "signature": "sig2"})])
        self.assertEqual(len(self.sent), 2)
        self.assertIn("sig2", self.sent[1])

    def test_a_failed_purchase_check_is_sent_once_for_its_commit_with_the_words_the_buyer_reads(self):
        self.feed([check(CHECK), check(CHECK), check({**CHECK, "commit": "c2"})])
        self.assertEqual(len(self.sent), 2)
        for words in ("kasor.app:", "check of a purchase after a deploy failed", "commit: c1",
                      "path: Pay a $25 Pack with USDC", "step: the Pack payment", "words: Not enough USDC.",
                      "failures: 2"):
            self.assertIn(words, self.sent[0])
        self.assertIn("commit: c2", self.sent[1])

    def test_a_token_that_can_no_longer_pay_is_sent_once_a_day(self):
        lost = {"level": "error", "msg": "token-unpayable", "mint": "BRSmint", "day": "2026-12-18", "page": "p1",
                "symbol": "BRS", "price": 25, "reason": "No swap route to USDC now.",
                "since": "2026-12-18T19:07:00.000Z"}
        again = {**lost, "page": "p2", "reason": "Swaps pay over 10% under CoinGecko's price now.",
                 "since": "2026-12-18T22:00:00.000Z"}
        self.feed([origin(lost), origin(again), origin({**lost, "mint": "BONKmint", "symbol": "BONK"})])
        self.assertEqual(len(self.sent), 2)
        for words in ("kasor.app:", "can no longer pay", "at most once a day", "symbol: BRS", "mint: BRSmint", "price: 25",
                      "reason: No swap route to USDC now.", "since: 2026-12-18T19:07:00.000Z"):
            self.assertIn(words, self.sent[0])
        self.feed([origin({**again, "day": "2026-12-19", "since": "2026-12-19T08:00:00.000Z"})])
        self.assertEqual(len(self.sent), 3)

    def test_each_line_is_taken_only_from_the_unit_that_writes_it(self):
        self.feed([origin(CHECK), check(UNVERIFIED), check(CHECK, site="beta")])
        self.assertEqual(self.sent, [])

    def test_a_purchase_check_that_could_not_run_is_a_failed_unit(self):
        self.feed([json.dumps({"USER_UNIT": "kasor-purchase-check-mainnet.service", "UNIT_RESULT": "exit-code",
                               "MESSAGE": "Failed"})])
        self.assertEqual(self.sent, ["kasor.app: kasor-purchase-check-mainnet.service failed (exit-code)."])

    def test_other_lines_other_units_and_broken_lines_are_ignored(self):
        self.feed([
            origin({"level": "error", "msg": "pack-split-alert"}),
            origin(UNVERIFIED, site="beta"),
            json.dumps({"_SYSTEMD_USER_UNIT": "kasor-mainnet.service", "MESSAGE": "[pack probe] {\"at\":1}"}),
            json.dumps({"_SYSTEMD_USER_UNIT": "kasor-mainnet.service", "MESSAGE": [1, 2]}),
            "not json", "[1]",
        ])
        self.assertEqual(self.sent, [])
        self.assertEqual(self.follower.record.owed, [])

    def test_a_failed_unit_is_sent_and_repeats_only_after_ten_minutes(self):
        failed = json.dumps({"USER_UNIT": "kasor-mainnet.service", "UNIT_RESULT": "exit-code", "MESSAGE": "Failed"})
        job = json.dumps({"USER_UNIT": "kasor-backup@mainnet.service", "JOB_RESULT": "failed", "MESSAGE": "Failed"})
        self.feed([failed, failed, job])
        self.assertEqual(self.sent, ["kasor.app: kasor-mainnet.service failed (exit-code).",
                                     "kasor.app: kasor-backup@mainnet.service failed (failed)."])
        self.clock += alert.REPEAT_AFTER - 1
        self.feed([failed])
        self.assertEqual(len(self.sent), 2)
        self.clock += 1
        self.feed([failed])
        self.assertEqual(len(self.sent), 3)

    def test_a_finished_or_stopped_unit_and_the_alert_unit_itself_are_not_failures(self):
        self.feed([
            json.dumps({"USER_UNIT": "kasor-recover@mainnet.service", "JOB_RESULT": "done", "MESSAGE": "Finished"}),
            json.dumps({"USER_UNIT": "kasor-mainnet.service", "UNIT_RESULT": "success", "MESSAGE": "Stopped"}),
            json.dumps({"USER_UNIT": "kasor-alert@mainnet.service", "UNIT_RESULT": "exit-code", "MESSAGE": "Failed"}),
            json.dumps({"USER_UNIT": "other.service", "UNIT_RESULT": "exit-code", "MESSAGE": "Failed"}),
        ])
        self.assertEqual(self.sent, [])

    def test_an_alert_that_cannot_leave_stays_owed_and_is_sent_later_with_growing_waits(self):
        for failure in (False, OSError("no route"), http.client.IncompleteRead(b"")):
            self.answer = failure
            self.follower.retry_at = 0
            self.follower.settle()
        self.answer = False
        self.follower.failures, self.follower.retry_at = 0, 0
        self.feed([origin(UNVERIFIED)])
        self.assertEqual([item["key"] for item in self.follower.record.owed], [KEY])
        self.assertEqual(self.follower.retry_at, self.clock + alert.RETRY_FIRST)
        self.answer = True
        self.follower.settle()
        self.assertEqual(self.sent, [])
        self.clock += alert.RETRY_FIRST
        self.answer = False
        self.follower.settle()
        self.assertEqual(self.follower.retry_at, self.clock + 2 * alert.RETRY_FIRST)
        for _ in range(12):
            self.clock = self.follower.retry_at
            self.follower.settle()
        self.assertEqual(self.follower.retry_at, self.clock + alert.RETRY_MOST)
        self.feed([origin(UNVERIFIED)])
        self.assertEqual(len(self.follower.record.owed), 1)
        self.answer = True
        self.clock = self.follower.retry_at
        self.follower.settle()
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.follower.record.owed, [])

    def test_an_owed_alert_survives_a_restart_and_a_sender_that_raises(self):
        self.answer = http.client.BadStatusLine("x")
        self.feed([origin(UNVERIFIED)])
        self.assertEqual(self.sent, [])
        self.answer = True
        self.start()
        self.follower.settle()
        self.assertEqual(len(self.sent), 1)
        self.assertIn("sig1", self.sent[0])

    def test_the_follower_resumes_after_the_last_line_it_wrote_down(self):
        self.assertEqual(alert.journal_command(None)[-1], "--lines=0")
        self.feed([json.dumps({"MESSAGE": "noise", "__CURSOR": "c1"}), origin(UNVERIFIED, cursor="c2")])
        self.start()
        self.assertEqual(self.follower.record.cursor, "c2")
        command = alert.journal_command(self.follower.record.cursor)
        self.assertEqual(command, ["journalctl", "--user", "--follow", "--output=json", "--after-cursor=c2"])

    def test_the_record_of_sent_alerts_is_bounded(self):
        record = self.follower.record
        for n in range(alert.KEPT + 20):
            record.owe(f"k{n}", "t")
            record.paid(record.owed[0], float(n))
        record.save()
        self.assertEqual(len(alert.Record(self.path).sent), alert.KEPT)
        self.assertIn(f"k{alert.KEPT + 19}", record.sent)
        self.assertNotIn("k0", record.sent)

    def test_lines_arrive_whole_and_a_quiet_stream_gives_a_turn_to_retries(self):
        read, write = os.pipe()
        stream = os.fdopen(read, "rb", buffering=0)
        self.addCleanup(stream.close)
        source = alert.lines(stream, 0.05)
        os.write(write, b"one\ntw")
        self.assertEqual(next(source), "one")
        self.assertIsNone(next(source))
        os.write(write, b"o\n")
        self.assertEqual(next(source), "two")
        os.close(write)
        self.assertEqual(list(source), [])

    def test_settings_are_read_from_the_file(self):
        path = self.path.with_name("alert.env")
        path.write_text("ALERT_TELEGRAM_TOKEN=123:abc\nALERT_TELEGRAM_CHAT=42\n")
        self.assertEqual(alert.settings(path), ("123:abc", "42"))


if __name__ == "__main__":
    unittest.main()
