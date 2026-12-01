---
status: superseded
---

> Superseded on 2026-12-01 by ADR 0007: Ailton chose a round decided by the pull over a SOL round.

# Pack Split: its accounts, its instructions, and what each refuses

Ticket 77, building on ADR 0003 (Pyth decides the round) and ADR 0004 (the winner signs the pack payment). Decisions 3 and 4 below were accepted by Ailton on 2026-11-30. The layout and the instructions are proposed and go through the cross-lab review before any code.

## Walk-through

1. Ana opens split 41 of a $25 pack, taking UP and paying $12.50.
2. Ben joins within 30 minutes, naming the terms he agrees to (Ana, UP, $25) and paying $12.50.
3. Our observer (Kasor's crank key) records the strike: the first update of Pyth's SOL/USD account published after Ben joined, $72.04. The round ends 15 minutes after that price.
4. The observer records the result: the first update published after the end, $72.31. UP wins.
5. Ana taps Rip. One transaction carries the pack's memo and `pay_pack`, and $25 goes to Collector Crypt's treasury. Collector Crypt sends Ana the Card.
6. Anything not done in time refunds:
   - nobody joins: Ana's half comes back;
   - no strike or no result inside its window: each Player takes their own half back;
   - Ana never rips: after 7 days she can take the $25 as USDC.

## Accounts

**SplitConfig** (PDA `["split_config"]`; created only by the Config's admin):
- `paused`, `next_split_id` (incremented with checked arithmetic, never set by an admin instruction), `revision` (incremented by every change)
- `observer`: Kasor's crank key. Rotating it revokes the old key for every split: a split's observations need a signer equal to both its copied observer and the current one, so a compromised key is cut off and its pending rounds time out to refunds.
- `cc_treasury`: Collector Crypt's USDC token account
- `pyth_feed`: the sponsored account `7UVim…jLiE`; `pyth_owner`: `rec5EKM…`; `feed_id`: SOL/USD `ef0d8b6f…`
- `max_pot`, `max_conf_bps`
- `join_secs` (1,800), `observe_window_secs` (90), `round_secs` (900), `take_after_secs` (604,800)

Every duration is bounded when set.

**PackSplit** (PDA `["pack_split", split_id u64]`; ids come from `next_split_id`, so a closed split's address is never reused):
- `version`, `bump`, `split_id`, `opener`, `opener_side`, `joiner`, `pot` (even, non-zero)
- `terms`: a copy of the SplitConfig fields above as they were when the split opened. A later admin change never touches an open split, and pausing stops only new splits and joins, never an exit.
- `state`: Open, Joined, Live, Decided, Paid, Refunding, TakenAsUsdc or Closed. Each exit moves the state once: `pay_pack` and `take_pot` each consume Decided, and the first timeout refund or tie moves to Refunding.
- `join_deadline`, `joined_at`, `strike_deadline`, `strike_at`, `round_end`, `result_deadline`, `strike`, `end_price`, `expo` (stored with the strike), `winner_side`, `decided_at`
- `opener_refunded`, `joiner_refunded`

**Escrow:** the split's USDC token account. It is a PDA `["split_escrow", split]` with the split as authority, the classic Token program and the Config's USDC mint.

## Instructions

| Instruction | Who | What | Refuses |
|---|---|---|---|
| `open_split(side, pot, expected_revision)` | the opener signs | takes `next_split_id`, copies the terms (refused if the SplitConfig's `revision` is not the one the app showed), moves `pot/2` into the escrow | paused; a pot that is odd, zero or above `max_pot`; a mint other than the Config's USDC |
| `join_split(split_id, opener, opener_side, pot)` | anyone but the opener | checks the named terms, moves `pot/2` in, sets `joined_at` | not Open; past the join deadline; the opener; named terms that differ; paused |
| `record_strike` | the observer | reads the price (see "One price check"), requires `publish_time > joined_at` and a call within `observe_window_secs` of joining; sets `strike`, `strike_at = publish_time`, `round_end = strike_at + round_secs` | anyone else; not Joined; a price not newer than the join; outside the window |
| `decide_split` | the observer | reads the price, requires `round_end ≤ publish_time ≤ round_end + observe_window_secs`. Above the strike, UP wins; below it, DOWN wins; equal, a tie, which starts refunds | anyone else; not Live; outside the window |
| `pay_pack` | the winner signs | moves the pot to the split's `cc_treasury` and marks it Paid in the same instruction | not Decided; any other signer; a destination other than the split's treasury; a call that is not itself a top-level instruction (stack height); a transaction other than, in order, compute-budget instructions, exactly one Memo instruction (program pinned, exact `cc-<uuid>:open` format) and exactly one `pay_pack` (this program, this discriminator), read through the pinned instructions sysvar |
| `refund_half` | anyone, for one Player | Open past `join_deadline`: the opener's half. Joined past `strike_deadline`, Live past `result_deadline`, or a tie: either half. Each half goes to its own Player's canonical USDC account, independently. | anything else; a half already refunded |
| `take_pot` | anyone | Decided and unpaid, `take_after_secs` after `decided_at`: the pot to the winner's own USDC account (created by the caller if missing), so a winner who disappears does not strand it | earlier; any other destination |
| `close_split` | anyone | when nothing is owed: sends any surplus (dust someone sent) to the opener, closes the escrow and the split, rent to the opener | anything owed still in it |
| `init_split_config`, `set_split_config` | the Config's admin | creates or changes the SplitConfig | anyone else; out-of-bounds durations |

### One price check

Used for both the strike and the result:
- the account is the split's `pyth_feed`, owned by `pyth_owner`, with the PriceUpdateV2 discriminator and length;
- the feed id matches;
- the verification is Full;
- the price is positive;
- for the result, the exponent equals the one stored with the strike;
- `conf × 10,000 ≤ max_conf_bps × price`, in u128;
- `publish_time` is not in the future.

A price that fails any of these is refused. If no usable price arrives inside the window, the Players take their halves back.

### Windows and the clock

- The strike: `joined_at < publish_time`, and `Clock.now ≤ strike_deadline = joined_at + observe_window_secs`.
- The result: `round_end ≤ publish_time ≤ Clock.now ≤ result_deadline = round_end + observe_window_secs`, where `round_end = strike_at + round_secs`.
- `refund_half` for an unresolved round is allowed only when `Clock.now > ` the deadline that applies. At `result_deadline` only `decide_split` can succeed, and one second later only refunds can, so the two never race.
- Equal prices are a tie, and both halves come back.
- The observer abstains when it cannot tell which eligible update came first (after downtime); the round then times out to refunds.

### Where refunds and payouts go

Every USDC payout goes to the Player's canonical USDC account (the associated token account of their wallet and the Config's USDC). The caller may create it if the Player closed it. Rent always goes to the opener. Deposits must come from the signer's own account in the Config's USDC.

## Decision 3: when the pack cannot be bought

The winner may pay for any pack whose price is exactly the pot, from any machine. `pay_pack` checks only the amount, the destination and that a memo is present: Collector Crypt opens a pack only if its memo and price match, so a wrong memo is the winner's own loss and harms no one else. After 7 days without a pack, `take_pot` pays the winner in USDC. That is the only case where money replaces the pack.

## Decision 4: round length and a Card-backed half

- **Round:** a split takes a joiner for up to 30 minutes, and the round runs 15 minutes from the join.
- **The latest moment** a half can be stuck is the join deadline plus the strike window, the round and the result window: about 48 minutes after opening. After that, `refund_half` returns it.
- **A Card-backed half:** the app offers one only when that moment comes at least the six-hour buffer before the Loan's Deadline, the same rule as ticket 44. On chain a half is plain USDC, and the program knows nothing about Loans. The half is spent on a chance at a pack, not on USDC: the Loan is due as usual, win or lose. The winner Repays from their own funds or the Card is sold at the Deadline. The app says so before the Borrow.
- **Devnet:** Loans last about 15 minutes there, so the Card-backed devnet run needs a longer devnet Longest Loan (Ailton's call, since the Config is shared).

## Cross-lab review (Codex, 2026-11-30) and how it was reconciled

Verdict: redesign. Each objection and what changed:

1. **The joiner chooses the strike** (blocker). Fixed: the strike is the first sponsored update published after the join, recorded by the observer.
2. **Two genuine prices can award opposite winners** (blocker). Fixed by Ailton's Decision A (2026-11-30): only the observer records the strike and the result, each the first update after its boundary, inside a window. The price is still Pyth's, checked on chain. Kasor has no stake in either side, but it chooses the moment within the window, and that trust is accepted for now. With a Hermes API key the crank could post the exact first price after each boundary (`prev_publish_time < boundary ≤ publish_time`) and the program would require it; that is planned for mainnet if Pyth access is affordable.
3. **Price checks differed between instructions.** Fixed: one price check (above).
4. **Payment succeeds but no Card arrives** (blocker). Ailton's Decision B (2026-11-30): Kasor reimburses the winner from its treasury whenever the purchase record (ADR 0002) shows a paid split pack with no delivery. Collector Crypt is asked to guarantee delivery or a refund for these payments. The server requests the pack immediately before `pay_pack`, so its reservation is fresh.
5. **A memo shared by two payments.** Fixed: exactly one memo and one `pay_pack` per transaction.
6. **Mutable terms and reused addresses.** Fixed: terms are copied per split, ids come from a counter, the joiner names the terms, the admin is the Config's, and exits keep working while paused.
7. **A refund or rent held hostage.** Fixed: halves refund independently, surplus is swept to the opener before closing, the escrow seeds, authority, token program and mint are pinned, and a zero pot is refused.
8. **Loan timing.** Fixed: the app says a Card-backed half buys a chance at a pack, so the Loan stays due. The refund bound covers the only USDC that can come back.

## Second pass (Codex, 2026-11-30): build with listed changes

All applied above:
- the strike-age remnant removed;
- the exponent stored with the strike, and confidence in u128;
- the stack-height and order checks in `pay_pack`;
- the counter and terms revision;
- canonical refund accounts and a permissionless `take_pot`;
- `join_deadline` and disjoint deadlines, so decide and refund never race (the new blocker);
- observer revocation by rotation;
- reimbursement bound to the purchase record (ADR 0004).

ADR 0003 is corrected: Kasor's observer chooses which eligible update to submit, a trust accepted under Decision A.

## Risks for the review

- **The end price (now handled by the observer, see above).** Without a Hermes key (Pyth's public Hermes answered "unauthorized" on 2026-11-30, even for the latest price), the program can only see the sponsored account. It updates about every 30–40 seconds. `prev_publish_time` there is Pyth's previous second, not the previous on-chain update. So the result is the first update `decide` sees inside the window. If our crank misses the first update, a Player could hold back an unfavourable one and call on a later update inside the 90-second window. With a Hermes key, the crank could post the exact first price after the end (`prev_publish_time < round_end ≤ publish_time`) and the program would require it.
- **The memo check proves a memo is present, not which pack it names.** That is safe only because only the winner can sign `pay_pack`.
- **Pyth's PriceUpdateV2 layout is parsed by hand.** We check the account's owner, its discriminator and its length.
- **Collector Crypt's behaviour is undocumented** (the ticket 44 spike). If it changes, `pay_pack` could pay for a pack Collector Crypt does not open. The winner's app calls `openPack` immediately, and the purchase record (ADR 0002) tracks delivery.
