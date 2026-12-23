#!/usr/bin/env python3
"""Tell the operator when a paid Pack's Card first goes to anyone but its buyer.

It runs on a machine none of Kasor's servers can reach, and asks them nothing. The Vault writes the seller's prefix and
the Pack's id into the memo of both the payment and the delivery, so every Pack sold with Kasor's partner key is found on
the chain. The buyer is whoever's USDC paid the Vault: a wallet, or the address of a room's slot or a Pack Split.

    pack_recipients.py <devnet|mainnet> <state file> <Telegram token file> <Telegram chat file>

One run reads what is new and ends; a timer starts it each minute. It ends with 1 when anything is left to try again.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import NamedTuple

SPL_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d"
TOKEN_METADATA = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
BUBBLEGUM = "BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY"
CORE_TRANSFER = "24o"
BUBBLEGUM_TRANSFER_V2 = bytes.fromhex("772806ebeaddf831")
# Beside the Card's own transfer, a delivery holds only these.
QUIET = {"ComputeBudget111111111111111111111111111111", "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"}


class Network(NamedTuple):
    site: str
    rpc: str
    vault: str
    treasury: str
    prefix: str


NETWORKS = {
    "devnet": Network(
        site="beta.kasor.app (devnet)",
        rpc="https://api.devnet.solana.com",
        vault="A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv",
        treasury="9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
        prefix="cc",
    ),
    "mainnet": Network(
        site="kasor.app",
        rpc="https://api.mainnet-beta.solana.com",
        vault="GachaNgyXTU3zFogQ8Z5jR2BLXs8215X2AtEH18VxJq3",
        treasury="D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk",
        prefix="yu07w",
    ),
}
PAGE = 1000
# A payment smaller than any Pack's price is not a buyer: anyone can send the Vault dust under a Pack's memo.
SMALLEST_PAYMENT = 1_000_000
ORPHAN_AFTER = 15 * 60
# The Vault refunds a paid Pack nobody opened from 2 hours 10 minutes.
UNDELIVERED_AFTER = 3 * 3600
BLIND_AFTER = 15 * 60
# The first look reads this far back, so a Pack already paid for is checked too.
LOOK_BACK = 4 * 3600
DAY = 24 * 3600
KEPT = 30 * DAY


class Unreadable(Exception):
    """A delivery of a shape this does not know, so nobody can be named as the Card's first owner."""


def base58(text):
    number = 0
    for letter in text:
        number = number * 58 + "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".index(letter)
    return bytes(len(text) - len(text.lstrip("1"))) + number.to_bytes((number.bit_length() + 7) // 8, "big")


def steps_of(tx):
    inner = [step for group in tx["meta"].get("innerInstructions") or [] for step in group["instructions"]]
    return tx["transaction"]["message"]["instructions"] + inner


def payers(tx, net):
    """Whose USDC this transaction paid to the Vault, each named once."""
    found = []
    for step in steps_of(tx):
        parsed = step.get("parsed")
        if step.get("programId") != SPL_PROGRAM or not isinstance(parsed, dict):
            continue
        info = parsed.get("info", {})
        if parsed.get("type") not in ("transfer", "transferChecked") or info.get("destination") != net.treasury:
            continue
        amount = info.get("amount") or info.get("tokenAmount", {}).get("amount")
        payer = info.get("authority") or info.get("multisigAuthority")
        if payer and int(amount) >= SMALLEST_PAYMENT and payer not in found:
            found.append(payer)
    return found


def signed_by_vault(tx, net):
    first = tx["transaction"]["message"]["accountKeys"][0]
    return first["pubkey"] == net.vault and first["signer"] is True


def recipient(tx, net):
    """Who owns the Card after the Vault's delivery."""
    moves = [step for step in tx["transaction"]["message"]["instructions"] if step.get("programId") not in QUIET]
    if len(moves) != 1:
        raise Unreadable(f"{len(moves)} instructions beside the memo")
    move = moves[0]
    program, accounts = move.get("programId"), move.get("accounts") or []
    if program == CORE and move.get("data") == CORE_TRANSFER and len(accounts) > 4:
        return accounts[4]
    if program == BUBBLEGUM and base58(move.get("data", ""))[:8] == BUBBLEGUM_TRANSFER_V2 and len(accounts) > 5:
        return accounts[5]
    if program == TOKEN_METADATA:
        def holders(balances):
            return {(b["mint"], b["owner"]) for b in balances or [] if b["uiTokenAmount"]["amount"] == "1"}
        meta = tx["meta"]
        gained = holders(meta.get("postTokenBalances")) - holders(meta.get("preTokenBalances"))
        if len(gained) == 1:
            return next(iter(gained))[1]
    raise Unreadable(f"program {program}")


class Watch:
    def __init__(self, network, path, rpc, send, now=time.time):
        self.net = NETWORKS[network]
        self.path, self.rpc, self.send, self.now = Path(path), rpc, send, now
        self.memo = re.compile(
            rf"(?<![a-z0-9_-])({self.net.prefix}-[0-9a-f]{{8}}(?:-[0-9a-f]{{4}}){{3}}-[0-9a-f]{{12}}):(open|send)(?![a-z0-9])")

    def load(self):
        # A damaged file stops the run: starting afresh would silently forget the Packs still open.
        if self.path.exists():
            return json.loads(self.path.read_text())
        return None

    def save(self, state):
        temp = self.path.with_suffix(".new")
        temp.write_text(json.dumps(state))
        os.replace(temp, self.path)

    def new_signatures(self, address, last, since):
        """Everything since the last signature read, or since the first look's start. An answer that does not reach back
        that far has a gap, and is refused."""
        found, before = [], None
        while True:
            options = {"limit": PAGE, "commitment": "finalized", **({"before": before} if before else {})}
            page = self.rpc("getSignaturesForAddress", [address, options])
            for row in page:
                if row["signature"] == last or (last is None and (row.get("blockTime") or since) < since):
                    return found
                found.append(row)
            if len(page) < PAGE:
                raise OSError("the RPC's history does not reach the last look")
            before = page[-1]["signature"]

    def transaction(self, signature):
        tx = self.rpc("getTransaction", [signature, {"encoding": "jsonParsed", "commitment": "finalized",
                                                     "maxSupportedTransactionVersion": 0}])
        if not tx or not tx.get("meta"):
            raise OSError(f"the RPC does not have {signature} yet")
        return tx

    def begin(self):
        now = self.now()
        return {"since": now - LOOK_BACK, "read": now, "blind": False, "said": now, "checked": 0,
                "cursors": {self.net.treasury: None, self.net.vault: None}, "packs": {},
                "owed": [f"{self.net.site}: the Pack alarm starts watching that every paid Pack's Card reaches its buyer, "
                         "from four hours ago. If nobody just installed it, its record was lost and earlier Packs go "
                         "unchecked."]}

    def read_chain(self, state):
        for address in (self.net.treasury, self.net.vault):
            rows = self.new_signatures(address, state["cursors"][address], state["since"])
            for row in reversed(rows):
                named = self.memo.findall(row.get("memo") or "")
                if row["err"] is None and named:
                    self.take(state, row, named)
            if rows:
                state["cursors"][address] = rows[0]["signature"]

    def take(self, state, row, named):
        tx = self.transaction(row["signature"])
        for pack_id, what in named:
            pack = state["packs"].get(pack_id) or {"payers": {}, "sends": {}, "told": [], "at": row.get("blockTime") or self.now()}
            if what == "open":
                for payer in payers(tx, self.net):
                    pack["payers"].setdefault(payer, row["signature"])
            elif signed_by_vault(tx, self.net) and row["signature"] not in pack["sends"]:
                try:
                    pack["sends"][row["signature"]] = recipient(tx, self.net)
                except (Unreadable, KeyError, TypeError, IndexError) as error:
                    pack["sends"][row["signature"]] = None
                    pack["why"] = str(error)
            if pack["payers"] or pack["sends"]:
                state["packs"][pack_id] = pack

    def tell(self, state, pack_id, pack, kind, words):
        if kind in pack["told"]:
            return
        pack["told"].append(kind)
        facts = [f"Pack: {pack_id}"]
        facts += [f"paid by {payer} in {signature}" for payer, signature in pack["payers"].items()]
        facts += [f"sent to {owner or 'an unread address'} in {signature}" for signature, owner in pack["sends"].items()]
        state["owed"].append("\n".join([f"{self.net.site}: {words}", *facts]))

    def judge(self, state):
        now = self.now()
        for pack_id, pack in list(state["packs"].items()):
            age = now - pack["at"]
            if pack["sends"] and pack["payers"]:
                if None in pack["sends"].values():
                    self.tell(state, pack_id, pack, "unread",
                              f"could not read who got a Pack's Card ({pack.get('why')}). Look at the delivery by hand.")
                owners = {owner for owner in pack["sends"].values() if owner}
                if (owners - set(pack["payers"]) or len(pack["payers"]) > 1) and pack.pop("fine", False):
                    state["checked"] = max(0, state["checked"] - 1)
                if owners - set(pack["payers"]):
                    self.tell(state, pack_id, pack, "elsewhere",
                              "ALARM. A Pack's Card did not go to the one who paid for it. Kasor's server may be in "
                              "someone else's hands: stop sales first, then look.")
                elif len(pack["payers"]) > 1:
                    self.tell(state, pack_id, pack, "two payers",
                              "more than one wallet paid under a Pack's memo. Look now: if the Card went to anyone but "
                              "the Pack's own buyer, treat it as an ALARM. If it reached the buyer, the other payment "
                              "is a stranger's.")
                if not pack["told"] and not pack.get("fine"):
                    pack["fine"] = True
                    state["checked"] += 1
            elif pack["sends"]:
                # A Pack paid before the first look's start has a payment this never read.
                if age >= ORPHAN_AFTER and pack["at"] >= state["since"] + UNDELIVERED_AFTER:
                    self.tell(state, pack_id, pack, "orphan", "a Pack's Card was sent and no payment for it was found.")
            elif age >= UNDELIVERED_AFTER:
                self.tell(state, pack_id, pack, "undelivered",
                          "a Pack was paid for three hours ago and no Card was sent. The Vault should have refunded it.")
            if age >= KEPT:
                del state["packs"][pack_id]

    def settle(self, state):
        while state["owed"]:
            try:
                sent = self.send(state["owed"][0][:3500])
            except Exception as error:  # noqa: BLE001 - any failure to send keeps the message owed
                # Only the kind of failure: the error's text can hold the address with the bot's token.
                print(f"not sent yet: {type(error).__name__}", file=sys.stderr)
                sent = False
            if not sent:
                return False
            state["owed"].pop(0)
            self.save(state)
        return True

    def note(self, state):
        count, waiting = state["checked"], sum(not pack.get("fine") for pack in state["packs"].values())
        reached = "1 Pack reached its buyer" if count == 1 else f"{count} Packs reached their buyers"
        return f"{self.net.site}: the Pack alarm is running. Since its last daily note {reached}, {waiting} waiting or told."

    def run(self):
        state = self.load()
        if state is None:
            state = self.begin()
            self.save(state)
            return self.settle(state)
        # Told before reading, from the last run's record, so a run that hangs and is killed cannot keep it quiet.
        if not state["blind"] and self.now() - state["read"] >= BLIND_AFTER:
            state["blind"] = True
            state["owed"].append(f"{self.net.site}: the Pack alarm cannot read the chain. Until it can, a Card sent to "
                                 "the wrong wallet goes unseen.")
            self.save(state)
        told = self.settle(state)
        try:
            self.read_chain(state)
            self.judge(state)
        except Exception as error:  # noqa: BLE001 - whatever stopped it, nothing half-read is kept and the next run retries
            print(f"not read: {type(error).__name__}: {error}", file=sys.stderr)
            return False
        state["read"] = self.now()
        if state["blind"]:
            state["blind"] = False
            state["owed"].append(f"{self.net.site}: the Pack alarm reads the chain again, from where it stopped.")
        if self.now() - state["said"] >= DAY:
            state["owed"].append(self.note(state))
            state["said"], state["checked"] = self.now(), 0
        self.save(state)
        return told and self.settle(state)


def json_rpc(url):
    def call(method, params):
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        for wait in (1, 2, 4, 8, 16, 30, None):
            request = urllib.request.Request(url, body, {"content-type": "application/json"})
            try:
                with urllib.request.urlopen(request, timeout=20) as reply:
                    answer = json.load(reply)
                if "result" not in answer:
                    raise OSError(f"{method}: {answer.get('error')}")
                return answer["result"]
            except urllib.error.HTTPError as error:
                if error.code != 429 or wait is None:
                    raise
                time.sleep(wait)
    return call


def telegram(token, chat):
    def send(text):
        body = urllib.parse.urlencode({"chat_id": chat, "text": text}).encode()
        with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/sendMessage", body, timeout=20) as reply:
            return json.load(reply).get("ok") is True
    return send


def main():
    network, state, token, chat = sys.argv[1:]
    send = telegram(Path(token).read_text().strip(), Path(chat).read_text().strip())
    rpc = json_rpc(os.environ.get("RPC_URL") or NETWORKS[network].rpc)
    raise SystemExit(0 if Watch(network, state, rpc, send).run() else 1)


if __name__ == "__main__":
    main()
