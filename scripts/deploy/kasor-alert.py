#!/usr/bin/env python3
"""Follow one site's journal and tell the operator, by Telegram, what needs a person."""
import json
import os
import select
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

SITES = {"beta": "beta.kasor.app", "mainnet": "kasor.app"}
# Lines written for a person, each by one unit of the site: each is sent once for its own subject, which is its first
# three fields unless a fourth item names how many.
WATCHED = {
    "checkout-settlement-unverified": (
        "kasor-{site}.service",
        "a sale or swap landed but could not be confirmed. The buyer was told it is being checked by hand.",
        ("session", "kind", "signature", "reason"),
    ),
    "purchase-alert:paid-overdue": (
        "kasor-{site}.service",
        "a Pack was paid for and not opened in time. Its wallet may buy other Packs again; this Pack stays held "
        "until its refund is recorded.",
        ("purchase", "signature"),
    ),
    "purchase-alert:released-unresolved": (
        "kasor-{site}.service",
        "a paid Pack with no Card and no refund on record was written off: its wallet may pay for that Pack again.",
        ("purchase", "wallet", "signature", "by"),
    ),
    "purchase-alert:refund-unproven": (
        "kasor-{site}.service",
        "Collector Crypt says a Pack that never opened was refunded, but the chain does not prove it. Nothing was "
        "recorded: check the refund and record it with the refund command.",
        ("purchase", "signature", "refund", "why"),
    ),
    "purchase-alert:refund-found": (
        "kasor-{site}.service",
        "Collector Crypt refunded a Pack that never opened, and the chain shows the buyer was paid back. Kasor did "
        "not record it (report only): check the refund and record it with the refund command.",
        ("purchase", "signature", "refund"),
    ),
    "purchase-alert:refund-missing": (
        "kasor-{site}.service",
        "a Pack that never opened has no refund on record a day after it was due. Check it with Collector Crypt.",
        ("purchase", "signature"),
    ),
    "token-unpayable": (
        "kasor-{site}.service",
        "a published page's token can no longer pay for its cheapest Pack: no swap sells it for USDC under the "
        "payment rules, so its holders can only pay in USDC. Its owner sees it on Your communities; only more USDC "
        "liquidity for it brings it back. Sent when it stops paying, at most once a day per token.",
        ("mint", "day", "symbol", "page", "price", "reason", "since"),
        2,
    ),
    "purchase-check-failed": (
        "kasor-purchase-check-{site}.service",
        "the check of a purchase after a deploy failed. Nothing was rolled back: the site is as deployed.",
        ("commit", "path", "step", "words", "failures"),
    ),
}
REPEAT_AFTER = 600
KEPT = 500
RETRY_FIRST = 15
RETRY_MOST = 300


def classify(site, entry):
    """What one journal entry asks of the operator: (key, repeats, text), or None."""
    message = entry.get("MESSAGE")
    if not isinstance(message, str):
        return None
    unit = entry.get("USER_UNIT") or ""
    result = entry.get("UNIT_RESULT") or entry.get("JOB_RESULT")
    if unit.startswith("kasor-") and not unit.startswith("kasor-alert") and result not in (None, "done", "success"):
        return (f"unit:{unit}", True, f"{SITES[site]}: {unit} failed ({result}).")
    if not message.startswith("{"):
        return None
    try:
        line = json.loads(message)
    except ValueError:
        return None
    if not isinstance(line, dict):
        return None
    # The purchase lanes write every alert under one message and name it in `event`.
    name = f"purchase-alert:{line.get('event')}" if line.get("msg") == "purchase-alert" else line.get("msg")
    watched = WATCHED.get(name)
    if not watched or entry.get("_SYSTEMD_USER_UNIT") != watched[0].format(site=site):
        return None
    words, fields = watched[1], watched[2]
    facts = [f"{field}: {line[field]}" for field in fields if isinstance(line.get(field), (str, int, float))]
    subject = "|".join(str(line.get(field)) for field in fields[: watched[3] if len(watched) > 3 else 3])
    return (f"{name}:{subject}", False, "\n".join([f"{SITES[site]}: {words}", *facts]))


class Record:
    """What the follower must not forget across a restart: where it read to, what went out, what is still owed."""

    def __init__(self, path):
        self.path = Path(path)
        try:
            kept = json.loads(self.path.read_text())
        except (OSError, ValueError):
            kept = {}
        self.sent = kept.get("sent", {})
        self.owed = kept.get("owed", [])
        self.cursor = kept.get("cursor")

    def due(self, key, repeats, now):
        if any(item["key"] == key for item in self.owed):
            return False
        at = self.sent.get(key)
        return at is None or (repeats and now - at >= REPEAT_AFTER)

    def owe(self, key, text):
        self.owed.append({"key": key, "text": text})

    def paid(self, item, now):
        self.owed.remove(item)
        self.sent[item["key"]] = now
        for old in sorted(self.sent, key=self.sent.get)[:-KEPT]:
            del self.sent[old]

    def save(self):
        temp = self.path.with_suffix(".new")
        temp.write_text(json.dumps({"sent": self.sent, "owed": self.owed, "cursor": self.cursor}))
        os.replace(temp, self.path)


def telegram(token, chat, method, **fields):
    body = urllib.parse.urlencode({"chat_id": chat, **fields}).encode()
    with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/{method}", body, timeout=20) as reply:
        return json.load(reply).get("ok") is True


class Follower:
    def __init__(self, site, record, send, now=time.time):
        self.site, self.record, self.send, self.now = site, record, send, now
        self.failures, self.retry_at = 0, 0.0

    def read(self, raw):
        """Take one journal line: what it asks for is owed, and written down, before anything is sent."""
        try:
            entry = json.loads(raw)
        except ValueError:
            return
        if not isinstance(entry, dict):
            return
        found = classify(self.site, entry)
        if found and self.record.due(found[0], found[1], self.now()):
            self.record.owe(found[0], found[2])
        if found or entry.get("__CURSOR"):
            self.record.cursor = entry.get("__CURSOR") or self.record.cursor
            self.record.save()

    def settle(self):
        """Send what is owed, oldest first. A failure keeps it owed and waits longer before the next try."""
        if not self.record.owed or self.now() < self.retry_at:
            return
        for item in list(self.record.owed):
            try:
                ok = self.send(item["text"])
            except Exception as error:  # noqa: BLE001 - any failure to send keeps the alert owed
                ok = False
                print(f"alert not sent yet: {type(error).__name__}", file=sys.stderr, flush=True)
            if not ok:
                self.failures += 1
                self.retry_at = self.now() + min(RETRY_MOST, RETRY_FIRST * 2 ** (self.failures - 1))
                return
            self.failures = 0
            self.record.paid(item, self.now())
            self.record.save()


def lines(stream, wait):
    """Each line of `stream` as it arrives, and None whenever `wait` seconds pass with nothing new."""
    pending = b""
    while True:
        ready, _, _ = select.select([stream], [], [], wait)
        if not ready:
            yield None
            continue
        chunk = os.read(stream.fileno(), 65536)
        if not chunk:
            return
        *whole, pending = (pending + chunk).split(b"\n")
        for line in whole:
            yield line.decode("utf-8", "replace")


def journal_command(cursor):
    return ["journalctl", "--user", "--follow", "--output=json", f"--after-cursor={cursor}" if cursor else "--lines=0"]


def settings(path):
    values = dict(line.split("=", 1) for line in Path(path).read_text().splitlines() if "=" in line)
    return values["ALERT_TELEGRAM_TOKEN"].strip(), values["ALERT_TELEGRAM_CHAT"].strip()


def main():
    site = sys.argv[1]
    if site not in SITES:
        raise SystemExit(f"unknown site {site}")
    state = Path.home() / "state" / site
    mode = sys.argv[2] if len(sys.argv) > 2 else "follow"
    token, chat = settings(sys.argv[3] if len(sys.argv) > 3 else state / "alert.env")
    if mode == "test":
        raise SystemExit(0 if telegram(token, chat, "sendMessage", text=f"{SITES[site]}: alert test from the server.") else 1)
    if mode == "reach":
        # Proves the token and the chat without sending the operator a message.
        raise SystemExit(0 if telegram(token, chat, "getChat") else 1)
    record = Record(state / "alert-seen.json")
    follower = Follower(site, record, lambda text: telegram(token, chat, "sendMessage", text=text[:3500]))
    journal = subprocess.Popen(journal_command(record.cursor), stdout=subprocess.PIPE)
    follower.settle()
    for raw in lines(journal.stdout, RETRY_FIRST):
        if raw is not None:
            follower.read(raw)
        follower.settle()
    raise SystemExit(journal.wait() or 1)


if __name__ == "__main__":
    main()
