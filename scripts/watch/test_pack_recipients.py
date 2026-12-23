"""No network or credentials: a fake chain answers from recorded transactions, and the sender is a list."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location("watch", HERE / "pack_recipients.py")
watch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watch)

PROGRAM_PAID = json.loads((HERE / "fixtures/program-paid-packs-devnet.json").read_text())
CYCLES = json.loads((HERE.parents[1] / "apps/web/test/fixtures/mainnet-pack-cycles.json").read_text())
NET = watch.NETWORKS["mainnet"]
ID = "yu07w-11111111-2222-4333-8444-555555555555"
ANA, BEN, THIEF = "Ana", "Ben", "Thief"
HOUR = 3600
START = 1_800_000_000


def paid(buyer, amount=25_000_000, treasury=NET.treasury, inner=False):
    transfer = {"program": "spl-token", "programId": watch.SPL_PROGRAM, "parsed": {"type": "transferChecked", "info": {
        "authority": buyer, "destination": treasury, "tokenAmount": {"amount": str(amount)}}}}
    return {"meta": {"err": None, "innerInstructions": [{"instructions": [transfer]}] if inner else []},
            "transaction": {"message": {"accountKeys": [{"pubkey": buyer, "signer": True}],
                                        "instructions": [] if inner else [transfer]}}}


def delivered(owner, signer=NET.vault):
    return {"meta": {"err": None, "innerInstructions": []},
            "transaction": {"message": {"accountKeys": [{"pubkey": signer, "signer": True}], "instructions": [
                {"programId": watch.CORE, "data": watch.CORE_TRANSFER,
                 "accounts": ["card", "collection", signer, "holder", owner, "x", "x"]}]}}}


class Chain:
    """Signatures newest first, as the RPC lists them, each on the Vault's wallet or its USDC account."""

    def __init__(self):
        self.listed = {}
        self.txs = {}
        self.down = False

    def add(self, address, signature, memo, tx, at, err=None):
        self.listed.setdefault(address, []).insert(
            0, {"signature": signature, "memo": memo and f"[{len(memo)}] {memo}", "err": err, "blockTime": at})
        self.txs[signature] = tx

    def __call__(self, method, params):
        if self.down:
            raise OSError("down")
        if method == "getTransaction":
            return self.txs[params[0]]
        address, options = params
        rows = self.listed.get(address, [])
        names = [row["signature"] for row in rows]
        first = names.index(options["before"]) + 1 if "before" in options else 0
        return rows[first:][:options["limit"]]


class Recipients(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "state.json"
        self.chain, self.sent, self.now, self.answer = Chain(), [], START, True
        for address in (NET.treasury, NET.vault):
            self.chain.add(address, f"old {address}", None, {}, START - 10 * HOUR)
        self.run_once()
        self.sent.clear()

    def run_once(self, network="mainnet"):
        def send(text):
            if self.answer:
                self.sent.append(text)
            return self.answer
        return watch.Watch(network, self.path, self.chain, send, lambda: self.now).run()

    def pass_time(self, seconds):
        """Time with the alarm running, so it is not told as blind."""
        end = self.now + seconds
        while self.now < end:
            self.now += watch.BLIND_AFTER - 60
            self.run_once()

    def pay(self, tx, memo=f"{ID}:open", signature="pay"):
        self.chain.add(NET.treasury, signature, memo, tx, self.now)

    def deliver(self, tx, memo=f"{ID}:send:rabc", signature="send"):
        self.chain.add(NET.vault, signature, memo, tx, self.now)

    def test_a_card_that_reaches_its_buyer_says_nothing(self):
        self.pay(paid(ANA))
        self.deliver(delivered(ANA))
        self.run_once()
        self.assertEqual(self.sent, [])

    def test_a_card_sent_to_another_wallet_is_told_once(self):
        self.pay(paid(ANA))
        self.deliver(delivered(THIEF))
        self.run_once()
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        for fact in ("kasor.app", ID, ANA, THIEF, "pay", "send"):
            self.assertIn(fact, self.sent[0])

    def test_the_payment_and_the_delivery_may_be_read_in_different_runs(self):
        self.pay(paid(ANA))
        self.run_once()
        self.deliver(delivered(THIEF))
        self.run_once()
        self.assertEqual(len(self.sent), 1)

    def test_the_buyer_is_read_when_the_transfer_lists_its_signers(self):
        # Mainnet's Pack payments name the buyer as `multisigAuthority`: the Vault adds the signer to the transfer's accounts.
        tx = paid(ANA)
        info = tx["transaction"]["message"]["instructions"][0]["parsed"]["info"]
        info["multisigAuthority"] = info.pop("authority")
        self.pass_time(4 * HOUR)
        self.pay(tx)
        self.deliver(delivered(ANA))
        self.run_once()
        self.pass_time(watch.ORPHAN_AFTER)
        self.run_once()
        self.assertEqual(self.sent, [])

    def test_another_sellers_pack_is_not_ours(self):
        other = "jupiter-11111111-2222-4333-8444-555555555555"
        self.pay(paid(ANA), f"{other}:open")
        self.deliver(delivered(THIEF), f"{other}:send:rabc")
        self.run_once()
        self.assertEqual(self.sent, [])

    def test_a_second_payer_cannot_hide_the_buyer(self):
        self.pay(paid(ANA))
        self.pay(paid(THIEF), signature="decoy")
        self.deliver(delivered(THIEF))
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        self.assertIn("more than one wallet", self.sent[0])
        self.assertIn(ANA, self.sent[0])

    def test_a_strangers_payment_under_a_delivered_packs_memo_does_not_call_to_stop_sales(self):
        self.pay(paid(ANA))
        self.deliver(delivered(ANA))
        self.run_once()
        self.pay(paid(BEN, amount=1_000_000), signature="noise")
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        self.assertNotIn("stop sales", self.sent[0])

    def test_a_decoy_payment_after_the_delivery_does_not_quiet_it(self):
        self.pay(paid(THIEF), signature="decoy")
        self.deliver(delivered(THIEF))
        self.run_once()
        self.pay(paid(ANA))
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        self.pass_time(24 * HOUR)
        self.assertIn("0 Packs reached their buyers, 1 waiting", self.sent[-1])

    def test_a_strangers_dust_payment_with_our_memo_is_no_buyer(self):
        self.pay(paid(ANA))
        self.pay(paid(BEN, amount=1), signature="dust")
        self.pay(paid(BEN, treasury="elsewhere"), signature="elsewhere")
        self.deliver(delivered(ANA))
        self.run_once()
        self.assertEqual(self.sent, [])

    def test_a_delivery_memo_the_vault_did_not_sign_is_ignored(self):
        self.pay(paid(ANA))
        self.deliver(delivered(BEN, signer=BEN), signature="forged")
        self.deliver(delivered(ANA))
        self.run_once()
        self.assertEqual(self.sent, [])

    def test_a_delivery_of_an_unknown_shape_is_told(self):
        tx = delivered(ANA)
        tx["transaction"]["message"]["instructions"][0]["programId"] = "SomethingNew"
        self.pay(paid(ANA))
        self.deliver(tx)
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        self.assertIn("could not read", self.sent[0])

    def test_a_delivery_whose_payment_is_never_seen_is_told(self):
        self.pass_time(4 * HOUR)
        self.deliver(delivered(THIEF))
        self.run_once()
        self.assertEqual(self.sent, [])
        self.pass_time(watch.ORPHAN_AFTER)
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        self.assertIn("no payment", self.sent[0])

    def test_a_delivery_of_a_pack_paid_before_the_first_look_is_not_told(self):
        self.path.unlink()
        self.chain.add(NET.vault, "send", f"{ID}:send:rabc", delivered(ANA), self.now - 2 * HOUR)
        self.run_once()
        self.sent.clear()
        self.pass_time(5 * HOUR)
        self.assertEqual(self.sent, [])

    def test_a_paid_pack_never_delivered_is_told_once(self):
        self.pay(paid(ANA))
        self.run_once()
        self.pass_time(watch.UNDELIVERED_AFTER)
        self.run_once()
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        self.assertIn("no Card", self.sent[0])

    def test_a_late_card_to_another_wallet_is_told_after_the_undelivered_note(self):
        self.pay(paid(ANA))
        self.run_once()
        self.pass_time(watch.UNDELIVERED_AFTER)
        self.run_once()
        self.deliver(delivered(THIEF))
        self.run_once()
        self.assertEqual(len(self.sent), 2)
        self.assertIn(THIEF, self.sent[1])

    def test_a_failed_transaction_counts_for_nothing(self):
        self.chain.add(NET.treasury, "failed", f"{ID}:open", paid(THIEF), self.now, err={"x": 1})
        self.pay(paid(ANA))
        self.deliver(delivered(ANA))
        self.run_once()
        self.assertEqual(self.sent, [])

    def test_one_transaction_may_pay_for_two_packs(self):
        second = ID.replace("1111", "9999")
        self.pay(paid(ANA), f"{ID}:open; [48] {second}:open")
        self.deliver(delivered(ANA))
        self.deliver(delivered(THIEF), f"{second}:send:rabc", "send2")
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        self.assertIn(second, self.sent[0])

    def test_an_alert_telegram_refuses_stays_owed(self):
        self.pay(paid(ANA))
        self.deliver(delivered(THIEF))
        self.answer = False
        self.assertFalse(self.run_once())
        self.answer = True
        self.assertTrue(self.run_once())
        self.assertEqual(len(self.sent), 1)

    def test_more_signatures_than_one_page_are_all_read(self):
        self.pay(paid(ANA))
        self.deliver(delivered(THIEF))
        for n in range(watch.PAGE + 5):
            self.chain.add(NET.vault, f"n{n}", None, {}, self.now)
        self.run_once()
        self.assertEqual(len(self.sent), 1)

    def test_a_transaction_the_rpc_does_not_have_yet_is_read_again(self):
        self.pay(paid(ANA))
        self.deliver(None)
        self.assertFalse(self.run_once())
        self.chain.txs["send"] = delivered(THIEF)
        self.assertTrue(self.run_once())
        self.assertEqual(len(self.sent), 1)

    def test_a_chain_it_cannot_read_is_told_once_and_again_when_it_returns(self):
        self.chain.down = True
        for _ in range(3):
            self.now += watch.BLIND_AFTER
            self.assertFalse(self.run_once())
        self.assertEqual(len(self.sent), 1)
        self.assertIn("cannot read", self.sent[0])
        self.chain.down = False
        self.run_once()
        self.assertEqual(len(self.sent), 2)
        self.assertIn("reads the chain again", self.sent[1])

    def test_a_run_that_was_killed_before_this_one_is_told_before_reading(self):
        # systemd kills a run that hangs, so it says nothing itself. The next run tells it, whatever happens to that one.
        self.now += watch.BLIND_AFTER
        killed = self.chain
        self.chain = lambda *_: (_ for _ in ()).throw(KeyboardInterrupt)
        with self.assertRaises(KeyboardInterrupt):
            self.run_once()
        self.chain = killed
        self.assertEqual(len(self.sent), 1)
        self.assertIn("cannot read", self.sent[0])

    def test_a_transaction_without_a_time_is_taken_as_new(self):
        self.pass_time(4 * HOUR)
        self.chain.add(NET.vault, "send", f"{ID}:send:rabc", delivered(THIEF), None)
        self.assertTrue(self.run_once())
        self.sent.clear()
        self.pass_time(watch.ORPHAN_AFTER)
        self.assertTrue(self.run_once())
        self.assertIn("no payment", self.sent[0])

    def test_a_history_that_does_not_reach_the_last_look_is_not_taken_as_read(self):
        self.pay(paid(ANA))
        self.assertTrue(self.run_once())
        self.chain.listed[NET.treasury] = []
        self.pay(paid(BEN), signature="after the gap")
        self.assertFalse(self.run_once())

    def test_a_first_answer_with_no_history_is_not_taken_as_read(self):
        self.path.unlink()
        self.chain.listed[NET.treasury] = []
        self.run_once()
        self.assertFalse(self.run_once())

    def test_a_lost_record_is_told_even_while_the_chain_cannot_be_read(self):
        self.path.unlink()
        self.chain.down = True
        self.run_once()
        self.assertIn("record was lost", self.sent[0])
        self.now += watch.BLIND_AFTER
        self.run_once()
        self.assertIn("cannot read", self.sent[1])

    def test_the_first_look_checks_the_packs_of_the_last_hours(self):
        self.path.unlink()
        self.pay(paid(ANA))
        self.deliver(delivered(THIEF))
        self.now += HOUR
        self.run_once()
        self.run_once()
        self.assertIn(THIEF, self.sent[1])

    def test_a_first_look_says_what_it_means_when_nobody_installed_it(self):
        self.path.unlink()
        self.run_once()
        self.assertIn("record was lost", self.sent[0])

    def test_it_says_once_a_day_that_it_is_watching(self):
        self.pay(paid(ANA))
        self.deliver(delivered(ANA))
        self.run_once()
        self.pass_time(24 * HOUR)
        self.run_once()
        self.run_once()
        self.assertEqual(len(self.sent), 1)
        self.assertIn("1 Pack reached its buyer, 0 waiting", self.sent[0])

    def test_a_delivery_it_could_not_read_is_not_counted_as_checked(self):
        tx = delivered(ANA)
        tx["transaction"]["message"]["instructions"][0]["programId"] = "SomethingNew"
        self.pay(paid(ANA))
        self.deliver(tx)
        self.run_once()
        self.pass_time(24 * HOUR)
        self.run_once()
        self.assertIn("0 Packs reached their buyers, 1 waiting", self.sent[-1])

    def test_a_state_file_it_cannot_read_stops_it(self):
        self.path.write_text("{")
        with self.assertRaises(ValueError):
            self.run_once()


class RealTransactions(unittest.TestCase):
    def test_a_rooms_slot_and_a_split_pay_and_receive_their_own_card(self):
        net = watch.NETWORKS["devnet"]
        for kind in ("room", "split"):
            pack = PROGRAM_PAID[kind]
            payers = watch.payers(pack["open"]["tx"], net)
            self.assertEqual(len(payers), 1, kind)
            self.assertEqual(watch.recipient(pack["send"]["tx"], net), payers[0], kind)

    def test_the_first_owner_is_read_from_every_kind_of_card(self):
        for cycle in CYCLES["cycles"]:
            self.assertEqual(watch.recipient(cycle["send"]["tx"], NET), cycle["wallet"])
        for other in CYCLES["otherDeliveries"]:
            self.assertEqual(watch.recipient(other["tx"], NET), other["wallet"], other["kind"])

    def test_another_bubblegum_instruction_is_not_read_as_a_transfer(self):
        tx = copy.deepcopy(next(d for d in CYCLES["otherDeliveries"] if d["kind"] == "compressed")["tx"])
        for step in tx["transaction"]["message"]["instructions"]:
            if step["programId"] == watch.BUBBLEGUM:
                step["data"] = "3" + step["data"][1:]
        with self.assertRaises(watch.Unreadable):
            watch.recipient(tx, NET)

    def test_two_card_transfers_in_one_delivery_are_not_read_as_one(self):
        tx = copy.deepcopy(CYCLES["cycles"][0]["send"]["tx"])
        steps = tx["transaction"]["message"]["instructions"]
        steps.append(next(step for step in steps if step["programId"] == watch.CORE))
        with self.assertRaises(watch.Unreadable):
            watch.recipient(tx, NET)


if __name__ == "__main__":
    unittest.main()
