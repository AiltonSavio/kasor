---
status: accepted
---

# A Loan takes a compressed Card

Adds a fourth Card standard beside Core, pNFT and legacy NFT. Builds on ADR 0012, which moves compressed Cards out of a Pack Split, and ADR 0009, which builds every Exit in the SDK.

## The problem

Ana pulls a compressed Card from `pokemon_cnft`, insured at $50, buyback $42.50. It has no account: it is leaf 161 of Collector Crypt's tree `CCTREEA8…` (depth 20, canopy 14, so six proof nodes), in the Core collection `CCryptUfe…`, and its address is Bubblegum's PDA `["asset", tree, nonce]`. Until now she could not borrow against it.

## Decision

`Loan.standard` 3 is a compressed Card. Nothing existing changes: no account layout, no existing instruction. `Loan.card` is the asset id; the Loan stays at `["loan", card]` and the leaf's owner is the Custody `["custody", card]`. Nothing about the leaf is stored, because Collector Crypt rewrites a leaf's metadata (and so its data hash) while it sits anywhere.

| Instruction | Leaf arguments | What it does with the leaf |
|---|---|---|
| `deposit_compressed(leaf)` | yes | Bubblegum `TransferV2` Player → Custody, the Player as owner and delegate: a listed Card (with a marketplace delegate) is not that leaf and is refused (tested), and Bubblegum's transfer refuses a frozen or non-transferable one. Tree and collection pinned to Collector Crypt's. |
| `draw_compressed(…, leaf, ed25519_ix_index)` | yes | Account compression's read-only `verify_leaf` of the node Bubblegum V2 would store with the Custody as owner and delegate, flags 0 and Collector Crypt's collection: the Custody still holds the Card, with no delegate and no freeze of its own, in the moment the Pool lends. No Card account: the Loan and the Custody are derived from `loan.card`. |
| `reclaim_compressed(n, leaf)` | yes | `TransferV2` Custody → Player. A separate plain-wallet payer may pay Bubblegum's fee, as for a legacy NFT. |
| `settle_compressed(n, quote, leaf)` | yes | `TransferV2` Custody → the Quote's destination, then the shared `authorize_and_pay` and payout. |
| `forfeit_compressed(n, leaf)` | yes | `TransferV2` Custody → the Config's Treasury. |
| `forfeit_lost_compressed(n, root, nonce, leaf_now)` | what the tree holds now | No transfer: account compression's `verify_leaf` that the Card is lost (below, added 2026-12-07). |

`leaf` is the `CompressedLeaf` of ADR 0012; the proof's nodes below the canopy are the trailing accounts. The Exits take the leaf's actual delegate as an account (the Custody itself, as a transfer in leaves none) and any account compression tree and collection: `card == asset_id(tree, leaf.nonce)` (`WrongCompressedCard`) already pins the tree, and Bubblegum checks the rest against the leaf.

### What makes the checks hold

- **The leaf moved is the Loan's.** Every instruction derives the Loan and the Custody from the Card and checks the Card is the asset id of the tree and nonce passed. Bubblegum derives the same asset id when it rebuilds the leaf, so a stray leaf someone sent to the same Custody cannot leave through this Loan. Every instruction also requires the leaf's index to be its nonce (`LeafIndexNotNonce`): Bubblegum mints leaf `num_minted` by appending it, so the two match in a tree only Bubblegum appends to, and the DAS API joins them the same way. That is what lets an empty node at the nonce's index prove the Card burned.
- **Only the Custody's leaf moves.** Bubblegum rebuilds the leaf with the Custody as owner and moves it only if account compression finds exactly that leaf under a root it remembers. A stale proof, someone else's leaf and wrong hashes all fail inside the CPI with `Invalid root recomputed from proof`, which a program cannot catch; the tests assert that text.
- **The Draw lends only against a Card the Custody holds now.** Collector Crypt's permanent transfer, burn and freeze delegates can act between the Deposit and the Draw; the on-chain proof closes that window. A leaf whose flags say frozen or non-transferable is refused by name (`CompressedCardLocked`). The leaf does not show a freeze of the whole Core collection, which Bubblegum also obeys (`CollectionIsFrozen` at every Exit, `compressed_loan.rs`), and the Draw reads no collection: the Attestor refuses a Draw while the collection is frozen or unreadable, for Core Cards as well (ticket 93). Only the seconds between its read and the Draw are left, the same issuer risk as a freeze after the Draw.
- **The sale goes where the Quote says.** A compressed Settle takes the destination from its account, so a different destination changes what Collector Crypt signed and `cc_buyback` refuses the sale (an allow-listed one with `Ed25519MessageMismatch`, another with `DestinationNotAllowed`); the leaf's move is undone with it.
- **The Player's share goes to the Player or to the Claim account.** One `payout` account: the Player's own USDC account when the Player settles, otherwise it must be the Player's Claim account at its canonical address (`WrongClaimToken`).

### Transaction size

The constraint that shaped the interface. Measured through the SDK with the real program, devnet's Bubblegum and tree, our lookup table (Collector Crypt's 12 entries, ours, Bubblegum's three programs, the tree, its config, the collection and the allow-listed destination) and a 100-byte memo (`packages/sdk/test/compressedLoan.test.ts`):

| Transaction | Bytes |
|---|---|
| Draw (Player and Attestor signing) | 1,231 |
| Draw, 53-byte memo, destination outside our table | measured in the same test, under 1,232 |
| Settle by the Player (with the idempotent creation of her USDC account) | 1,189 |
| Settle by a stranger | 1,180 |
| Reclaim of a drawn Loan | 758 |
| Forfeiture | 854 |

The Draw has one byte to spare at the 100-byte memo cap (`SHARED_PACKET_MEMO_MAX_LEN`; Collector Crypt's real memo is 47 to 53 bytes), so nothing can be bundled with a compressed Draw.

## Options considered

- **No leaf check at the Draw; the Attestor reads the DAS API first** (the spike's sketch). Rejected by the cross-lab review: the Attestor's read and the Draw are seconds apart, and the Quote commits to the Card's address, not to its leaf, so Collector Crypt moving or burning the leaf in between would leave the Pool lending against nothing.
- **The Attestor attests a root and the Draw requires it to be the tree's current root.** Smaller, but any change anywhere in the tree (Collector Crypt edits in bursts) would refuse the Draw, and the program would trust the Attestor's proof check.
- **A Card account on the Draw**, as on the other standards: 33 bytes the Draw does not have (1,264 bytes measured).
- **The Quote's destination as an argument, a separate Player destination and Claim account, a separate payer on the Settle** (the legacy NFT shape): the cross-lab review estimated 1,244 to 1,381 bytes. One payout account, the destination as an account (in our table) and the caller paying bring it to 1,180 to 1,189.
- **Storing the leaf's hashes at the Deposit** to save bytes: a metadata rewrite by Collector Crypt would lock the Card in the Custody.

## Cases accepted, stated plainly

- **A Card Collector Crypt burns, takes or makes non-transferable cannot leave the Custody; `forfeit_lost_compressed` closes its Loan** (below). A Card it freezes stays the Loan's until it is thawed: the Loan stays open meanwhile.
- **A metadata rewrite by Collector Crypt is not exercised in a test.** The design passes the leaf's current hashes from the DAS API at every move and stores none, so a rewrite changes only what the SDK reads; no test runs Bubblegum's `UpdateMetadataV2` on a Custody-held leaf and then exits.
- **Every move needs the DAS API.** The six lowest proof nodes are not on chain. The SDK reads `getAsset` and `getAssetProof` together and refuses answers of two moments, answers for another Card, answers without the leaf hash that ties them, and a leaf not at its nonce's index (`fetchCompressedCard`). Account compression replays the changes its 64-root buffer remembers onto a proof; past them it still accepts a proof whose path reaches the current root. Either way only the leaf as the tree holds it now passes (`a_draw_built_before_the_card_left_…` in `compressed_loan.rs`). A proof that fails must be read again.
- **Collector Crypt's API has quoted a compressed Card for a wallet, not for a program holder.** Collector Crypt says every standard works the same. Until one is seen, the Attestor must not sign a compressed Draw; the Exits never depend on that.
- **All compressed Cards share one tree**, which the Deposit and the three Exits write, so two of them cannot land in the same instant; the Draw and the close of a Lost compressed Card only read it.

## A Card the Custody can never move again (added 2026-12-07)

Ana borrows 30 USDC against a compressed Card. Collector Crypt's permanent delegate burns it, moves it to Ben, or makes it non-transferable. Reclaim, Settle and Forfeit all need the Custody to move the Card, so all three fail; without more, Ana's Loan stays open for good, its 30 USDC counted as lent against the Pool's cap and the Card's Loan address taken.

**Decision (Ailton, 2026-12-07):** `forfeit_lost_compressed(n, root, nonce, leaf_now)`, anyone calling. `leaf_now` (`LeafNow`) is what the tree holds at the leaf, read from the DAS API: `Burned`, or the leaf's fields (`Leaf`). The program checks the Card is the asset id of the tree and `nonce`, makes the node (empty for `Burned`; for `Leaf`, Bubblegum V2's hash, refused with `CompressedCardNotLost` when the Custody owns it and it is transferable) and has account compression's read-only `verify_leaf` check it at index `nonce`. Account compression accepts a recent root but replays the tree's later changes and refuses a leaf changed since, so the proof is of the leaf now: a proof read while the Card was away is refused once it is back (tested).

- **A drawn Loan** closes once a Forfeit would open, with a Forfeit's books: 30 USDC leaves `outstanding_principal` for `forfeited_unpaid`, the Treasury's debt to the Pool, repaid with `repay_forfeited`. Ana keeps the 30 USDC, as after a Forfeit; Kasor bears the loss and recovers it from Collector Crypt off chain. The Grace Period still gives Ana her chance to Reclaim if the Card comes back.
- **A Loan never drawn** closes at once: nothing was lent, and the Card's new owner can then Deposit it. The cost: a moved Card that later comes back to the Custody would have let the open Loan Reclaim it; once closed, it waits for Collector Crypt's delegate like any returned Card (item 3 below). We take that over a Loan address kept from the Card's new owner.
- **Either way** the receipt account is swept to the Player's Claim account as in a Forfeit, the Loan's rent goes to the Player, and `LostCardForfeited` records who the tree showed owning the Card (`owner_now`, none when burned), which says nothing about who moved it.
- **A frozen Card is not lost**: the Custody still owns it and can move it once thawed. A non-transferable one is: Bubblegum only ever sets that flag and refuses every transfer of such a leaf, even by the permanent transfer delegate.
- **The Exit builder builds it** as the Loan's Forfeit when the chain can read a lost Card (`ExitChain.lostCompressedCard`), so a caller still never picks instructions by Card standard; a Loan never drawn is accepted for that Forfeit only when its Card is lost. A caller that chose the close because the Card was lost asks for it alone (`lostCardOnly`): the Settle Bot decides it without asking for a covering Quote, so if the Card is back in the Custody when the close is built, the builder refuses (`card-not-lost`) rather than build an ordinary Forfeit, and the Bot looks at the Loan again from the start (ticket 93).
- **The Settle Bot** looks at a drawn Loan whose Card is lost every hour until a Forfeit would open, so a Card that comes back is sold or forfeited as any other. It also tracks a compressed Card's Loan never drawn, looks at it every hour and closes it once its Card is lost.
- **The Player's terms are unchanged**, so no new terms version: for her it is a Forfeit of a Card she no longer has. Only Kasor's side differs (no Card reaches the Treasury).

**Options considered.** An admin-only write-off would rest on trusting the admin where this rests on a proof. Capping compressed principal limits the loss but still strands Loans; the Attestor (ticket 92) may still cap them.

**Cross-lab review (Codex, 2026-12-07): accept with changes.**

1. **`Burned` needs an authenticated leaf position**: a caller-chosen index, or a Card whose index differed from its nonce, would let an empty node elsewhere pass. Answered: every compressed instruction now refuses a leaf whose index is not its nonce, so no Loan can hold such a Card; tested at the Deposit and the Draw.
2. **A receipt left unswept (a frozen Claim account) stays at the Custody's address, which a later Loan on the same Card reuses.** The settled rule for every standard (the glossary's Receipt account: USDC sent there from outside a Settle goes to the Player of whichever Loan next sweeps it); the audit (ticket 93) confirmed it on all four standards and kept it. A compressed Loan never drawn reaches it with nothing frozen: its Player has no Claim account yet, so the Receipt account's balance waits for the Card's next borrower (`compressed_lost.rs`).
3. **A Card that returns to the old Custody after its Loan closed has no exit.** Accepted: nobody can Deposit it, and only Collector Crypt's permanent transfer delegate can move it, so Kasor asks Collector Crypt to send it to the Treasury, as with the rest of the loss.
4. **The SDK could not supply a burned Card's proof.** Answered: the reference DAS indexer still answers `getAssetProof` for a burned asset, with the empty leaf; `readLostCompressedCard` reads that. Not yet seen live on a burned Collector Crypt Card.
5. **The service and the app read only the existing exit events.** Left to ticket 92, which brings compressed Cards to the Settle Bot and the app; until then a lost-Card closure shows as a closed Loan with no reason.
6. **A Loan lost before its Draw, and a non-transferable Card, also strand.** Answered: both close (above).
7. **Grace Period and versioning.** Kept as above.

## The cross-lab review (Codex, 2026-12-07): build with listed changes

1. **The Settle did not fit (estimated 1,244 to 1,381 bytes).** Answered by the destination account, one payout account and the caller paying: 1,180 to 1,189 measured.
2. **The Draw could lend after the Custody lost the Card.** Answered by the on-chain `verify_leaf`; the Draw then measured 1,264 bytes, and dropping its Card account brought it to 1,231.
3. **A Card burned after the Draw strands the Loan and its share of the Pool's cap.** Answered on 2026-12-07 by `forfeit_lost_compressed` (above).
4. **Lending needs a live Quote for a program holder, separately from the Exits.** Stated above; the gate is the Attestor's.
5. **The SDK could not tell a stale proof from a lost Card, and `readCompressedCard` accepted two answers missing the leaf hash.** The pair now needs both hashes, equal; `fetchCompressedCard` checks the Card; the Exit builder refuses a chain with no DAS reader (`unsupported-standard`), a Card the Custody no longer holds (`card-unreadable`), a frozen one (`cannot-be-moved`) and an unreachable indexer (`could-not-check`). The Settle Bot still has to act on them; the service and the app have no DAS reader yet.
6. **The Exits asserted the leaf has no delegate.** They now take the leaf's delegate as an account; the Deposit stays strict.
7. **"Settle only at or above the Floor" was wrong in the brief.** The shared engine's rules apply unchanged: every rule in `tests/every_card.rs` runs for compressed Cards too.

## Measured

- **Program size:** 705,720 bytes on `main` before (sha256 `89919e86…ad9d`), 773,896 after (sha256 `e58805d2…0a7c`, +68,176, sBPF v3): about 0.35 SOL more rent at 5,080 lamports a byte. `forfeit_lost_compressed` brought it to 789,120 (sha256 `6a9422e5…d359`, +15,224, about 0.077 SOL).
- **Compute (LiteSVM):** `deposit_compressed` about 175,000, `draw_compressed` 127,000 to 139,000, `reclaim_compressed` about 183,000, `settle_compressed` about 260,000 to 268,000, `forfeit_compressed` about 178,000 to 187,000, `forfeit_lost_compressed` about 97,000 to 106,000 (991 bytes with no lookup table, 870 with ours).
