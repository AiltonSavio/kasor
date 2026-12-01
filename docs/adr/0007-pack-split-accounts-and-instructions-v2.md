---
status: accepted
---

# Pack Split v2: accounts, instructions, and what each refuses

Supersedes ADR 0005. The design decision is ADR 0006. This revision answers the first cross-lab review of v2 (Codex, 2026-12-01, verdict: redesign); each objection's answer is listed at the end. It keeps what the reviews of 0005 asked for:
- terms copied per split;
- ids from a counter;
- refunds to canonical accounts;
- exits that work while paused;
- pinned accounts;
- disjoint deadlines.

## Accounts

**SplitConfig** (PDA `["split_config"]`; created and changed only by the Config's admin):
- `paused`, `next_split_id` (checked increment; no setter), `revision`
- `server`: Kasor's server key, which co-signs prices and confirms reservations, deliveries and answers. Rotating it revokes it for every split, because each check needs both the split's copy and the current key.
- `cc_treasury`, `cc_fee_payer`: Collector Crypt's pack transaction signer
- `reimburser`: the Kasor account that funds reimbursements
- `in_flight_cap`: 250 USDC (Ailton, 2026-12-01), and `in_flight`: the total of pots paid but not yet confirmed delivered
- `max_answers` (6), `join_secs` (1,800), `buy_secs` (600), `decide_secs` (86,400)

**PackSplit** (PDA `["pack_split", split_id u64]`; the authority of its escrow and the owner of the pulled Card):
- `version`, `bump`, `split_id`, `opener`
- `machine`: the machine's code hash, and its `buyback_bps` (the machine's own buyback rate)
- `question` (kind and parameters), `pot`
- `answers`: up to 6, each with `price`, `holder` and `refunded`. The prices add up to `pot`.
- `terms`: a copy of the SplitConfig fields when the split opened
- `state`: Open, Full, Paid, Delivered, Decided, CardSent, Refunding, Reimbursed or Closed
- `memo`, `card`, `answer` (the true one)
- `join_deadline`, `buy_deadline`, `decide_deadline`

**Escrow:** the associated USDC account of the PackSplit PDA, the same account Collector Crypt's pack transaction names as its source.

## Instructions

| Instruction | Signers | What | Refuses |
|---|---|---|---|
| `open_split(machine, buyback_bps, question, prices, answer)` | the opener and the server (the server's signature is its approval of the machine, the question and the prices, as the Attestor co-signs a Borrow today) | takes `next_split_id`, copies the terms, records the answers and their prices, makes the opener the holder of `answer` and takes its price | paused; prices that do not add up to the pot; a pot above the cap or zero; more than `max_answers`; any signer missing |
| `join_split(split_id, answer, price)` | a Player | takes an empty answer at its recorded price. When every answer is held, the split is Full and `buy_deadline` starts. | not Open; past `join_deadline`; paused; an answer already held; a price other than the recorded one |
| `pay_pack(expiry)` | the server | pays the pot to `cc_treasury` and adds it to `in_flight` | not Full; past `buy_deadline`; `in_flight + pot` above the cap; an `expiry` already past. The transaction must hold at the top level, in order: compute budget, one Ed25519 instruction, exactly one Memo, then this instruction (stack height checked). The Ed25519 instruction verifies `cc_fee_payer`'s signature over exactly the bytes of a Collector Crypt pack message. Parsed to the end, that message must be legacy, with fee payer `cc_fee_payer`, compute budget, the Memo `cc-<uuid>:open` equal to this transaction's Memo, one transferChecked of exactly `pot` of the Config's USDC from this split's escrow (owned by this split) to `cc_treasury`, and compute budget. The server's signature is its statement that the reservation is fresh and from the split's `machine`. |
| `confirm_delivery(card, answer)` | the server | records the Card the pack's finalized delivery transaction (the one carrying the memo) sent to this split, and the answer that Card makes true; subtracts the pot from `in_flight`. For value questions the instruction also verifies Collector Crypt's signed Quote for that Card held by this split (`verify_quote`, policy pinned, unexpired) and refuses if its price, divided by `buyback_bps`, falls outside the answer's range, rounding written down per question. | not Paid; a Card not owned by this split now, or failing the Core allow-list; an answer out of range |
| `send_card` | anyone | moves the Card to the holder of the true answer (Core `TransferV1`, signed by the split's seeds) | not Delivered; any other destination |
| `refund_stake` | anyone, for one answer | Open past `join_deadline`, or Full past `buy_deadline` with nothing paid: that answer's price goes back to its holder's canonical USDC account (recreated by the caller if closed) | anything else; already refunded |
| `reimburse` | the reimburser | Paid with no delivery confirmed by `decide_deadline`: pays each holder their price from the reimburser's account, subtracts the pot from `in_flight`, and marks the split Reimbursed. A Card that arrives later can then be sent only to the reimburser. | earlier; anything but Paid |
| `cancel_split` | the opener | Open with nobody else joined: the opener's price back | anything else |
| `close_split` | anyone | when nothing is owed and the recorded Card has been sent or released: sweeps surplus USDC to the opener, closes the escrow and the split, rent to the opener (the opener pays all rent) | anything owed or held |
| `set_split_config` | the Config's admin | changes the SplitConfig and bumps `revision`; never touches open splits | anyone else; out-of-bound durations |

## The first review of v2 and how each objection is answered

1. **The machine was not bound (blocker).** It is now in the split's terms. The server's co-signature on `open_split` approves it, and its signature on `pay_pack` states that the reservation is from that machine.
2. **A stale reservation (blocker).** The server requests the pack after the split is Full and signs `pay_pack` with the reservation's `expiry`. Memos are unique in the purchase store (ADR 0002).
3. **Kasor could choose the Card or withhold (blocker).** `confirm_delivery` must name a Card the split holds now, taken from the finalized delivery transaction carrying the split's memo, which anyone can check. For value questions, the Quote must agree. Withholding leads to `reimburse` at the deadline. The server key is revocable for every pending split. The trust is stated in ADR 0006.
4. **No terminal path after payment (blocker).** Added: `reimburse` with `decide_deadline`, the `in_flight` cap of $250, and late Cards going to the reimburser.
5. **The governing Quote price.** The policy is pinned, the Quote must be unexpired, each machine's own `buyback_bps` is used, and rounding is written down. A Quote only checks the server's answer, so there is no single price to game.
6. **Parsing and transaction size.** The whole message is parsed to the end. A full worst-case `pay_pack` is serialized and simulated against 1,232 bytes as the first test, before the interface is frozen.
7. **Transfer failure and stray assets.** Only machines whose Cards are all Core, from the app's existing per-machine measure. Closing depends on recorded liabilities and the recorded Card, not on "no Card held".
8. **Net stakes.** Each answer records its own price, and refunds return exactly that.
9. **Cut and choose.** Gone: the app sets the prices. The opener can cancel while alone and pays all rent.

## Second review of v2 (Codex, 2026-12-01): build with listed changes

Each change below overrides the tables above.

- **Funded reimbursement (blocker).** `pay_pack` also moves the pot from the reimburser's account into a per-split reserve, the split's second USDC account. So every paid pot is backed before the money leaves. After `decide_deadline` (counted from the payment), anyone may call `reimburse`, which pays each holder their price from that reserve. When the Card is sent, the reserve goes back to the reimburser. `in_flight` is one checked counter, never reset by a revision. It is released exactly once: on the Card's transfer or on a reimbursement.
- **Atomic delivery and late Cards (blocker).** `confirm_delivery` records the Card and the answer and sends the Card to the winner in the same instruction, so a Card cannot freeze between the two. A split that was reimbursed keeps a minimal receipt (split id, memo, reimburser) that `close_split` does not delete. A Card that arrives late can be sent only to the reimburser, against that receipt. The opener pays its rent. The caller pays for a recreated refund account.
- **Deadlines and states.**
  - Payment is allowed only up to `buy_deadline`, and refunds only after it.
  - Confirmation is allowed only up to `decide_deadline`, and reimbursement only after it.
  - The first refund moves the split to Refunding, and further refunds run there.
- **Answers.**
  - Holders must be distinct wallets. Distinct wallets do not prove distinct people, and the app says so.
  - Every price is positive, and there are 2 to 6 answers covering every outcome.
  - The server allocates rounding remainders before signing (for example, three answers of a $25 pot cost $8.34, $8.33 and $8.33), and the program checks the sum.
- **What the server fixes when a split opens.** The server's co-signature on `open_split` covers:
  - the machine;
  - the pricing snapshot, by its hash;
  - the classifier version, the published rules for each question, including PSA 8.5, a missing grade, regional forms and trainer cards.

  An answer is decided under the rules the split opened with.
- **The Quote check.** The policy is pinned and the Quote must be unexpired. The comparison is integer: the Quote price in micro-USDC times 10,000 against the range bounds times `buyback_bps`. Edges are inclusive at the lower bound, as in the machine's `tierRanges`. A Card's insured value is fixed, so two valid Quotes for it cannot straddle a bound.
- **The outer payment signature is written down.** The purchase store records the outer `pay_pack` signature before the transaction is sent, not Collector Crypt's inner one.
- **Size first.** The first test serializes and simulates a worst-case `pay_pack` against the 1,232-byte limit: compute budget, the 490-byte Ed25519 instruction, the Memo, the server's signature and a separate fee payer.

## The trust, stated plainly

The program bounds what Kasor's server can do with money:
- payments go only to Collector Crypt, for a pack the escrow requested, and are backed by a funded reserve;
- the in-flight total is capped at $250.

It does not bound which holder a confirmed answer sends a Card to. A dishonest or compromised server could name the wrong answer for a derived question (Grade, Gen 1) and send a $400 Card to the wrong Player. For value questions, the Quote must agree, so the server cannot do that there. Every confirmation names the Card, the delivery transaction and the classifier version, so it can be checked afterwards. Rotating the server key revokes it for every pending split; those splits then end through reimbursement. Ailton accepted this trust on 2026-12-01 until Collector Crypt can sign delivery and classification.

## Measured: the payment's size (2026-12-01)

`apps/web/src/server/packSplit/payPack.ts` builds the worst-case payment from a captured Collector Crypt pack transaction (`test/fixtures/pack-tx-e1.json`, a 378-byte message). It holds:
- a compute budget instruction;
- the 490-byte Ed25519 instruction;
- the `cc-<uuid>:open` Memo;
- `pay_pack`;
- signatures from the server and from a separate fee payer.

Sizes:
- **1,078 bytes** with one shared address lookup table, 154 bytes under the 1,232-byte limit (`test/pack-split-pay.test.ts`; remeasured after the pool's authority joined the accounts);
- **1,292 bytes** without the table, 60 over the limit.

So the payment needs the table. The table holds every account that splits share: the Config, the SplitConfig, the reimbursement pool and its authority, Collector Crypt's treasury, the USDC mint, the Token program and the instructions sysvar. The split's own accounts (the split, its escrow, its reserve) and the invoked programs stay as plain accounts in the transaction.

**The reimbursement pool is program-owned.** It is a USDC account whose authority is a program PDA, `["reimburse_pool"]`, funded by Kasor's admin. `pay_pack` then moves each split's reserve from it with the PDA's seeds, and no reimburser signature has to fit in the payment.
