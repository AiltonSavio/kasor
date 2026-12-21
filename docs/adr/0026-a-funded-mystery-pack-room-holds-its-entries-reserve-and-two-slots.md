---
status: proposed
---

# A funded Mystery Pack Room holds its entries, its reserve and two slots

Devnet pilot, test USDC. Proposed; nothing here is approved for mainnet. It builds the rules Ailton approved on 2026-12-20 (pay for both Packs, then take the one random result, then open) into the rooms program of ADR 0025.

## Walk-through

Ana and Ben play One Piece Calm Sea ($25, listed first) and Trade Wind ($50). The Mystery pool holds 300 USDC.

1. Kasor's server picks a random room id and asks the Vault for one Pack for each of the room's two slot addresses. It keeps both signed pack messages. If either machine refuses, no room is offered.
2. Ana signs `open_room` with the server. Her 37.50 goes to the room's vault. The room is Open for 30 minutes.
3. Ben signs `join_room` with the server. His 37.50 joins hers, 25 moves to slot 0's USDC account and 50 to slot 1's, and 75 moves from the Mystery pool to the room's vault as its reserve. The room is Locked: it holds 150. The pool reads 225.
4. Within ten minutes the server sends `pay_slot` twice. Each one carries the Vault's signed message for that slot and moves that slot's price to the Vault. Each slot is now Paid and has a limit: 2 hours 15 minutes after its payment.
5. Anyone sends `request_room_assignment`. It creates the room's Allocation (ADR 0025) with a Cutoff five minutes ahead and sends the one VRF request. MagicBlock's answer lands in `accept_assignment`: bit 0 gives slot 0 to Ana.
6. The Vault opens both Packs. Each Card lands at its slot's address. The server, or the assignee, sends `deliver_core` for each: the Card goes to the assignee and that slot's part of the reserve (its price) returns to the pool. The pool reads 300 again.
7. Had Ben's Pack never opened, anyone could send `compensate` for slot 1 after its limit: 50 goes from the room's vault to Ben. If the Card turns up later Ben sends `swap_back_core`: he pays 50 into the pool and takes the Card.

## Accounts

| Account | Address | Holds |
|---|---|---|
| MysteryPool | `["mystery-pool"]` | admin, server, USDC mint, the Vault's pack signer and treasury account, the Vault's Core collection, Kasor's Treasury wallet, `paused`, the largest Pack price, `reserved` (the sum of every room's `held`) |
| Pool USDC | `["mystery-usdc"]`, a token account whose authority is the MysteryPool | Kasor's USDC not yet reserved |
| Room | `["room", room_id]` | state, the Roster (seats, Packs, entry, rule version), the pool settings copied when it opened, its times, `held`, `owed[2]`, two slots |
| Room vault | `["room-usdc", room]`, authority the Room | the first entry until the lock, then the reserve |
| Slot address | `["slot", room, index]`, no data | the buyer the Vault sees; it owns the slot's Card |
| Slot USDC | the slot address's associated token account | the slot's price from the lock until `pay_slot` |
| Allocation | ADR 0025's, `["allocation", 1, room_id]` | the Assignment; created only by `request_room_assignment` |

A slot in the Room: `state` (Unpaid, Paid, Delivered, Compensated, GivenUp, Released), `paid_at`, `limit`, the memo, the Card once handed over. Slot `i` pays for Pack `i`; after the Assignment its assignee is seat `i ^ bit`.

The Room copies the server, the Vault's signer, its treasury account, the collection and Kasor's Treasury when it opens. No later change to the pool's settings, and no pause, reaches an open room.

## Instructions

| Instruction | Signer | Allowed when | Effect |
|---|---|---|---|
| `init_pool`, `set_pool`, `withdraw_pool` | the program's upgrade authority, then the pool's admin | — | settings; a withdrawal takes only pool USDC, never a room's |
| `fund_pool` | anyone | — | USDC into the pool |
| `open_room(room_id, packs, entry, mint)` | seat 0 (a plain wallet, top level) and the server, which pays the rent | not paused; `2 × entry` equals the two prices; each price at most the pool's largest | creates the Room and its vault; entry in; join cutoff = now + 30 min |
| `leave_room` | seat 0 | Open | entry back; room Closed |
| `expire_room` | anyone, who pays for seat 0's USDC account if it is gone | Open and `now >` join cutoff | entry back to seat 0; room Closed |
| `join_room(mint)` | seat 1 (a plain wallet, top level, not seat 0) and the server, which pays the rent | Open, `now <=` join cutoff, pool USDC at least the two prices | entry in; prices to the slot accounts; reserve from the pool; `held` and `reserved` rise by the reserve; Locked; order cutoff = now + 10 min; request cutoff = now + 15 min |
| `pay_slot(index)` | the server | Locked, slot Unpaid, `now <=` order cutoff, top level, the transaction is exactly: compute budget (optional), the Vault's Ed25519 proof, the memo, this instruction | the Vault's message must name the slot address as buyer, the slot's USDC account, the mint, the Vault's treasury, the slot's price and the same memo; the price leaves; slot Paid; limit = now + 2 h 15 min |
| `request_room_assignment` | anyone, who pays | Locked, both slots Paid and `now <=` request cutoff | creates the Allocation in state requested with the Roster and Cutoff = now + 5 min; sends the VRF request; room Requested |
| `accept_assignment` | the VRF program's identity | ADR 0025, unchanged | the Allocation holds the bit |
| `unwind_room` | anyone | Locked and `now >` order cutoff with a slot Unpaid; or Locked and `now >` request cutoff; or Requested, the Allocation not assigned and `now >` its Cutoff | each seat is owed its entry out of the reserve; unspent slot USDC returns to the pool; room Unwound |
| `pay_owed(seat)` | anyone, who pays for the seat's USDC account if it is gone | `owed[seat] > 0` | the amount goes to that seat's associated token account |
| `deliver_core(index)` | the server or the assignee | Allocation assigned, slot Paid, `now <=` limit; the Card reads strictly as a Core asset owned by the slot address in the pinned collection | Card to the assignee; the slot's price from the vault to the pool; Delivered |
| `compensate(index)` | anyone | Allocation assigned, slot Paid, `now >` limit | the slot's price is owed to the assignee; Compensated |
| `swap_back_core(index)` | the assignee | slot Compensated; the Card as for `deliver_core` | the assignee pays the price into the pool; Card to the assignee; Delivered |
| `give_up(index)` | the assignee | slot Compensated | GivenUp |
| `release_core(index)` | Kasor's server | room Unwound and slot Paid, or slot GivenUp; the Card as for `deliver_core` | Card to Kasor's Treasury; Released |
| `sweep_slot(index)` | anyone | slot not Unpaid, or the room is over | whatever the slot's USDC account holds goes to the pool |
| `sweep_room` | anyone | — | whatever the room's vault holds beyond what the room recorded (the first entry while Open, `held` from the lock) goes to the pool |

Every pair of exits from one state has opposite clock conditions, and the Allocation's own rule refuses a result after its Cutoff, so `unwind_room` and an Assignment are never both possible.

## Accounting

- `held` is what a locked room's vault is recorded to hold. It rises by the reserve at the lock and falls with every payment the room makes out of it. `reserved` moves with it in the same instruction, so it always equals the sum of `held`. Before the lock the vault holds only the first entry, which `leave_room` and `expire_room` hand straight back; neither counter is involved.
- A slot's part of the reserve is its Pack's price. It is released to the pool on delivery or owed to the assignee on compensation, once, because the slot leaves Paid either way.
- At an unwind the room owes each seat its entry, 75 in all, which is exactly the reserve; an unpaid slot's unspent price goes to the pool at once. The sums are the decision's: unspent entries first, the reserve for the rest.
- After the lock a seat's money always goes through `owed` and `pay_owed(seat)`, one seat an instruction, so one seat's unusable USDC account never stops the other. A compensated assignee who swaps back before being paid still holds their `owed`: they pay the price to the pool and are paid it by `pay_owed`, in either order.
- No instruction pays a Player more than `owed`. Anything that arrives in a slot's USDC account after its payment goes to the pool.
- A slot's USDC account is never closed. A Room is never closed, so a room id and its slot addresses are never used twice.

## What this narrows from the decision

- **Core Cards only.** The two Packs' stock is Core (shares 1.00 and 0.9989 in the November sample). A pNFT, compressed or Legacy NFT pull has no handover instruction yet: its slot is compensated at the limit and the Card stays at the slot's address until an upgrade adds its handover and swap back. The decision's Held state (a pNFT whose recipient blocks it) arrives with the pNFT handover.
- **The server signs both entries.** It is how eligibility, the invitation and the Pack pair are enforced, and it stops strangers from locking the pool's USDC in rooms nobody will pay for.
- **A Pack is opened by a separate call to the Vault, which only Kasor's server makes.** The server makes it only after the Assignment. The program cannot see that call, so this order is the server's to keep; either Player can request the result themselves once both Packs are paid, so the server cannot hold a paid room back to look first.
- **A paid Pack of an unwound room is left unopened.** The Vault refunds a paid, unopened Pack to the account that paid, the slot's USDC account, from 2 hours 10 minutes after its request; `sweep_slot` sends that to the pool. Kasor gets the price back instead of a Card it did not choose. `release_core` is for a Card that lands anyway.
- **A compensated assignee may swap back at any time, with no deadline.** That is the approved rule; its cost is that the assignee decides after seeing the late Card, and Kasor carries that.
- **The Vault's two-hour rule runs from the request, not the payment.** The Packs are requested before the room opens, so the Vault's deadline falls before the slot's limit: by 15 minutes plus the time from the request to the payment, which is up to 40 minutes inside the room and however long the server held the answer before opening it. The program cannot see a pack message's age. The server therefore opens a room only with answers a few seconds old; an older one costs Kasor a compensation, never a Player. The limit stays Kasor's promise.

## Gates 1 to 3, as observed on devnet on 2026-12-20

- The pack memo is `cc-<uuid>:open:v<digits>:c<64 hex>`, 117 bytes, for a program-owned buyer on both machines. The pack message is a 451-byte legacy message. The rooms program takes that memo and nothing shorter.
- `altPlayerAddress` and `turbo` change nothing in the signed message, and the memo's terms hash is the same with and without them. The program cannot see them: the trust in Kasor's server stands as the decision states it.
- The Vault's documentation refuses a buyer address after more than 100 unpaid Pack requests in ten minutes. A stranger can do that to a slot address once the room id is public, which is why the server requests both Packs before the room exists.

## Review

A fresh reviewer argued against the first draft on 2026-12-21, before any layout was written. Its verdict was *redesign*. Each point, checked against the code:

| # | Objection | Answer |
|---|---|---|
| 1 | Two paid Packs whose result nobody can request leave the reserve locked for good | Taken. `request_room_assignment` has its own cutoff, 15 minutes after the lock; past it a Locked room unwinds whatever was paid. |
| 2 | Nothing ties a Card to the Pack that produced it; the slot records a Card only at handover | Kept as the decision states it. A slot hands over only a Card its own address owns. A Card someone donates to a slot could be named in place of the pull; whoever does that gives a Card away and the pull stays at the slot's address. Kasor's server checks the Vault's delivery transaction before it delivers. |
| 3 | An Open room's refund does not fit a counter that starts at the lock | Taken. Before the lock the entry is handed straight back and `held` and `reserved` are untouched. |
| 4 | USDC sent to a room's vault has no exit | Taken. `sweep_room`. |
| 5 | The payment proof names no Pack code | Kept as the decision states it: Kasor's server vouches for the machine, and anyone can check the memo at the Vault afterwards. The memo's terms hash is the same for every request to one machine at one pool version, but the Vault publishes no way to recompute it. |
| 6 | Creating the Allocation already requested needs its own validation | Taken. The Room's own rules build the Roster; `freeze_roster` still refuses kind 1. |
| 7 | The unwind must read an Allocation that someone already expired | Taken. It refuses only an assigned Allocation and needs the clock past the Cutoff. |
| 8 | Compensation followed by a swap back must not depend on the order of payments | Taken. `owed` survives a swap back. |
| 9 | The memo's length is not fixed | Taken. One to ten version digits; the slot keeps the memo with its length. |
| 10 | The payment fits 1,232 bytes only with the server as fee payer | Taken: 1,125 bytes by the reviewer's count. The SDK holds it with a test on the real instruction. |
| 11 | Later handovers need room in the slot | Taken. A slot keeps the Card's standard and a Held state; the Room has 64 spare bytes. |
| 12 | Closing a room would free its id | Kept: no Room is ever closed. |
