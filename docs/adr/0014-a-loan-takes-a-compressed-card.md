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
| `draw_compressed(…, leaf, ed25519_ix_index)` | yes | Account compression's read-only `verify_leaf` of the node Bubblegum V2 would store with the Custody as owner and delegate, flags 0 and Collector Crypt's collection: the Custody still holds the Card, unencumbered, in the moment the Pool lends. No Card account: the Loan and the Custody are derived from `loan.card`. |
| `reclaim_compressed(n, leaf)` | yes | `TransferV2` Custody → Player. A separate plain-wallet payer may pay Bubblegum's fee, as for a legacy NFT. |
| `settle_compressed(n, quote, leaf)` | yes | `TransferV2` Custody → the Quote's destination, then the shared `authorize_and_pay` and payout. |
| `forfeit_compressed(n, leaf)` | yes | `TransferV2` Custody → the Config's Treasury. |

`leaf` is the `CompressedLeaf` of ADR 0012; the proof's nodes below the canopy are the trailing accounts. The Exits take the leaf's actual delegate as an account (the Custody itself, as a transfer in leaves none) and any account compression tree and collection: `card == asset_id(tree, leaf.nonce)` (`WrongCompressedCard`) already pins the tree, and Bubblegum checks the rest against the leaf.

### What makes the checks hold

- **The leaf moved is the Loan's.** Every instruction derives the Loan and the Custody from the Card and checks the Card is the asset id of the tree and nonce passed. Bubblegum derives the same asset id when it rebuilds the leaf, so a stray leaf someone sent to the same Custody cannot leave through this Loan.
- **Only the Custody's leaf moves.** Bubblegum rebuilds the leaf with the Custody as owner and moves it only if account compression finds exactly that leaf under a root it remembers. A stale proof, someone else's leaf and wrong hashes all fail inside the CPI with `Invalid root recomputed from proof`, which a program cannot catch; the tests assert that text.
- **The Draw lends only against a Card the Custody holds now.** Collector Crypt's permanent transfer, burn and freeze delegates can act between the Deposit and the Draw; the on-chain proof closes that window. A leaf whose flags say frozen or non-transferable is refused by name (`CompressedCardLocked`).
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

The Draw has one byte to spare at the 100-byte memo cap (`PNFT_SETTLE_MEMO_MAX_LEN`; Collector Crypt's real memo is 47 to 53 bytes), so nothing can be bundled with a compressed Draw.

## Options considered

- **No leaf check at the Draw; the Attestor reads the DAS API first** (the spike's sketch). Rejected by the cross-lab review: the Attestor's read and the Draw are seconds apart, and the Quote commits to the Card's address, not to its leaf, so Collector Crypt moving or burning the leaf in between would leave the Pool lending against nothing.
- **The Attestor attests a root and the Draw requires it to be the tree's current root.** Smaller, but any change anywhere in the tree (Collector Crypt edits in bursts) would refuse the Draw, and the program would trust the Attestor's proof check.
- **A Card account on the Draw**, as on the other standards: 33 bytes the Draw does not have (1,264 bytes measured).
- **The Quote's destination as an argument, a separate Player destination and Claim account, a separate payer on the Settle** (the legacy NFT shape): the cross-lab review estimated 1,244 to 1,381 bytes. One payout account, the destination as an account (in our table) and the caller paying bring it to 1,180 to 1,189.
- **Storing the leaf's hashes at the Deposit** to save bytes: a metadata rewrite by Collector Crypt would lock the Card in the Custody.

## Cases accepted, stated plainly

- **A Card Collector Crypt takes, burns or freezes after the Draw cannot leave the Custody, and its Loan stays open.** Reclaim, Settle and Forfeit all need the Custody to move the leaf. The principal stays in `outstanding_principal`; no instruction writes it off. Core Cards carry the same delegates, but Collector Crypt is seen freezing and editing leaves. Who bears that loss is not decided on chain (`tests/compressed_loan.rs` pins today's behaviour).
- **A metadata rewrite by Collector Crypt is not exercised in a test.** The design passes the leaf's current hashes from the DAS API at every move and stores none, so a rewrite changes only what the SDK reads; no test runs Bubblegum's `UpdateMetadataV2` on a Custody-held leaf and then exits.
- **Every move needs the DAS API.** The six lowest proof nodes are not on chain. The SDK reads `getAsset` and `getAssetProof` together and refuses answers of two moments, answers for another Card, and answers without the leaf hash that ties them (`fetchCompressedCard`). A proof whose changes the tree's 64-root buffer still remembers lands; an older one is refused and must be read again.
- **Collector Crypt's API has quoted a compressed Card for a wallet, not for a program holder.** Collector Crypt says every standard works the same. Until one is seen, the Attestor must not sign a compressed Draw; the Exits never depend on that.
- **All compressed Cards share one writable tree**, so two compressed transactions cannot land in the same instant.

## The cross-lab review (Codex, 2026-12-07): build with listed changes

1. **The Settle did not fit (estimated 1,244 to 1,381 bytes).** Answered by the destination account, one payout account and the caller paying: 1,180 to 1,189 measured.
2. **The Draw could lend after the Custody lost the Card.** Answered by the on-chain `verify_leaf`; the Draw then measured 1,264 bytes, and dropping its Card account brought it to 1,231.
3. **A Card burned after the Draw strands the Loan and its share of the Pool's cap.** Stated above; whether to add a write-off is to be decided before any mainnet compressed Draw.
4. **Lending needs a live Quote for a program holder, separately from the Exits.** Stated above; the gate is the Attestor's.
5. **The SDK could not tell a stale proof from a lost Card, and `readCompressedCard` accepted two answers missing the leaf hash.** The pair now needs both hashes, equal; `fetchCompressedCard` checks the Card; the Exit builder refuses a chain with no DAS reader (`unsupported-standard`), a Card the Custody no longer holds (`card-unreadable`), a frozen one (`cannot-be-moved`) and an unreachable indexer (`could-not-check`). The Settle Bot still has to act on them; the service and the app have no DAS reader yet.
6. **The Exits asserted the leaf has no delegate.** They now take the leaf's delegate as an account; the Deposit stays strict.
7. **"Settle only at or above the Floor" was wrong in the brief.** The shared engine's rules apply unchanged: every rule in `tests/every_card.rs` runs for compressed Cards too.

## Measured

- **Program size:** 705,720 bytes on `main` before (sha256 `89919e86…ad9d`), 773,896 after (sha256 `e58805d2…0a7c`, +68,176, sBPF v3): about 0.35 SOL more rent at 5,080 lamports a byte.
- **Compute (LiteSVM):** `deposit_compressed` about 175,000, `draw_compressed` 127,000 to 139,000, `reclaim_compressed` about 183,000, `settle_compressed` about 260,000 to 268,000, `forfeit_compressed` about 178,000 to 187,000.
