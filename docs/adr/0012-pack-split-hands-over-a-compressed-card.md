---
status: accepted
---

# Pack Split hands over a compressed Card

Amends ADR 0011 (one confirmation and one late release per Card standard) and its gate ("a compressed NFT counts against the share").

## The problem

Ana, Ben, Carla and Dan split Pokémon Aurora (`eipokemon_250`) and pay $250 between them. 2 of Aurora's last 50 devnet pulls were compressed Cards: Bubblegum V2 leaves in Collector Crypt's tree `CCTREEA8…` (depth 20, canopy 14) and its Core collection `CCryptUfe…`. A compressed Card has no account. It is leaf `nonce` of the tree, and its address is Bubblegum's PDA `["asset", tree, nonce]`. Until now no split instruction moved one. Nobody would have won: Kasor's pool would pay the $250 back and the Card would stay in the split. So the gate kept Aurora shut, the one Pack of 33 with no Split card.

## Decision

Two instructions are added, as ADR 0011 added two per standard. Nothing existing changes: no account layout, no existing instruction's accounts or arguments. `PackSplit.card` records the compressed Card's address.

| Instruction | Arguments | Signers | What |
|---|---|---|---|
| `confirm_delivery_compressed` | as `confirm_delivery`, plus `leaf` | the server, a plain wallet that pays Bubblegum's 6,000-lamport fee | decides the split as every confirmation does (`check_answer`, `check_quote`, `finish_decision`), then moves the leaf from the split to the winner with Bubblegum's `TransferV2`, signed by the split's seeds |
| `release_late_compressed` | `leaf` | any plain wallet, which pays | as `release_late_card`: a Reimbursed split's compressed Card goes to the Config's Treasury |

`leaf` is `CompressedLeaf { root, data_hash, creator_hash, asset_data_hash, flags, nonce, index }`, the leaf as the DAS API reads it now and the root its proof was read against. The proof's nodes below the canopy (six for Collector Crypt's tree) are the instruction's trailing accounts, passed on to Bubblegum read-only.

### What makes the checks hold

The program does not read the leaf. It hands Bubblegum the leaf's parts and the accounts it is sure of. Bubblegum rebuilds the leaf hash from the asset id (derived from the tree and nonce), owner, delegate, nonce, the three hashes, the collection's hash and the flags. It moves the leaf only if account compression finds exactly that leaf at `index` under a root it remembers. So:

- **The split owns the Card now, unencumbered.** The confirmation passes the split as both owner and delegate. A delivery leaves no delegate (a transfer resets it), so a leaf with one is refused.
- **It is in Collector Crypt's collection.** The confirmation pins the collection to `CCryptUfe…` (`CollectionMismatch`); a leaf in any other collection hashes differently.
- **It is in Collector Crypt's tree.** The tree is pinned to `CCTREEA8…` (`WrongMerkleTree`), which also fixes the proof at six nodes and lets the tree and its config sit in the lookup table.
- **A stale proof is refused, and a fresh one lands.** Account compression repairs a proof from its last 64 changes. It refuses one when a change that touched the proof has left that buffer (`Invalid root recomputed from proof`). The split stays Paid, and the runner's next tick reads a fresh proof.
- **A frozen or non-transferable leaf** is refused by Bubblegum.
- **The asset id is derived, never named.** There is no Card account to get wrong: the address the Quote and the split record name is computed from the tree and nonce. A Core asset or pNFT mint passed as the tree is refused (`WrongMerkleTree`).

A late release checks only what moving the Card needs, because its destination is fixed. Any account-compression tree (`WrongMerkleTree` for anything else), any collection (Bubblegum's own address stands for none), and the leaf's real delegate are accepted. Only the split's ownership is proved, by Bubblegum.

### Transaction size and compute

The longest confirmation the program accepts is 1,129 bytes through the Pack Split table extended with Bubblegum, account compression, noop, the tree, its config and the collection (`apps/web/test/pack-split-handover-size.test.ts`). That case has a value Quote with a 100-byte memo, six distinct proof nodes and every number at its widest. The compressed confirmation caps a Quote's memo at 100 bytes (`SHARED_PACKET_MEMO_MAX_LEN`, as pNFT Draws and Settles already do; Collector Crypt's real memo is 47 bytes). At the 256-byte cap of the other confirmations it would not fit. Compute (LiteSVM, the real programs and devnet tree): confirmation 186,000 to 193,000, release 165,000. The SDK asks for 300,000.

### The server

- `checkDelivery` recognizes Collector Crypt's compressed delivery: compute budget, Bubblegum `TransferV2`, the `…:send:r…` memo, compute budget. The Card is the PDA of the transfer's tree and the nonce in its data; the new owner is the split. The fixture is a real devnet delivery.
- `splitCardOf` asks the DAS API when the Card's address holds no account, or only lamports someone sent it.
- Each confirmation and release reads `getAsset` and `getAssetProof` just before it is built (`readCompressedCard`). It refuses answers of two moments (the asset's leaf hash is not the proof's) and cuts the proof to the levels below the tree's canopy. `compressedHandoverRefusal` stops a confirmation the program would refuse (another owner, a delegate, frozen, another tree or collection) with its reason.
- The gate: the pack report adds a `split` verdict that counts compressed pulls as handed over (`splitHandoverShare`). The tier sample cannot tell a compressed Card from a missing account, so it still counts them against the share: an under-count, never an over-count.

## Options considered

**A `card` account and a `leaf_delegate` account on the confirmation**, checked against the tree and nonce. This was the first draft. The cross-lab review measured it at 1,315 bytes with a 256-byte memo: over the limit. Deriving the asset id and passing the split as the delegate removes both accounts.

**Any account-compression tree on the confirmation.** A wrong tree would still be refused, by Bubblegum rather than by name, and the tree could not go in the lookup table. Collector Crypt has one tree on each cluster. If it starts another, confirmations there are refused, the split is reimbursed, and the late release (any tree) still sends the Card to the Treasury.

**A per-split lookup table with the split, its reserve and its holders.** It would allow the 256-byte memo, but the server would have to create, warm and keep a table for every pending split. The memo cap costs nothing today.

## Cases accepted, stated plainly

- **Collector Crypt keeps power over the leaf.** Its permanent transfer, burn and freeze delegates can move, burn or freeze the Card in the split or after the winner has it. A frozen leaf can be neither confirmed nor released, and the split is reimbursed. This is the trust the spec already places in Collector Crypt for Core Cards. Collector Crypt is seen to freeze and rewrite leaves, so it is more likely here.
- **The server names the Card**, as ADR 0011 states for every standard. A compressed Card donated to the split could be named in place of the pull; the outcome records the Card and its standard, so every confirmation can be checked afterwards.
- **A winner cannot refuse a compressed Card**: there is no token account to encumber. A PDA winner receives it; using it needs its program.
- **Value questions need Collector Crypt's API to quote a compressed Card held by a split.** It quoted one held by a wallet (ticket 90). It refuses a Card the seller does not hold, so only a real split can show it. If it refuses, a compressed pull on a value split is reimbursed. The gate is per pack, not per question, and counts compressed pulls as handed over on every question. A devnet run with a compressed pull on a value split settles which it is; until then, that share is an assumption.
- **The DAS API must be up**, and must have caught up with the delivery, for a confirmation to be built. The server's RPC (`ATTESTOR_RPC_URL`, else `RPC_UPSTREAM_URL`) must answer `getAsset` and `getAssetProof`; Solana's public devnet endpoint does. The runner retries every tick until the decide deadline.
- **A stale proof is refused by account compression, not by a Kasor error.** A program cannot catch an error from inside a CPI. So a stale proof, a leaf the split does not own and a wrong nonce all fail with account compression's `Invalid root recomputed from proof`, and the tests assert that text. The server tells them apart before sending: `readCompressedCard` refuses a mismatched pair of DAS answers, and `compressedHandoverRefusal` names an owner, delegate, tree or collection that would fail.

## The cross-lab review (Codex, 2026-12-05): build with listed changes

1. **The confirmation did not fit (1,315 bytes).** Answered by the derived asset id, the split as delegate, the pinned tree in the table and the 100-byte memo cap: 1,129 bytes, measured in a test.
2. **The runner refused a compressed delivery before it looked at the Card.** `checkDelivery` now reads Bubblegum's transfer, tested on a real devnet delivery; the Purchase flow, which shares it, now records a compressed delivery too instead of alerting.
3. **Nonce and index have different jobs.** Both are arguments; the SDK takes the index from the proof's node index.
4. **A stale proof was not separated from a lost Card.** The SDK reads both DAS answers and refuses a mismatched pair. A LiteSVM test pushes a change out of the tree's buffer for real (64 appended leaves). It shows the old proof refused and a fresh one landing, and a proof whose changes the tree still remembers landing too.
5. **A late release needs DAS.** `cardAt` and the release read the leaf from DAS.
6. **Atomicity.** A test makes the decision fail after Bubblegum's transfer (`InFlightBelowZero`): the leaf stays with the split.
7. **No live Quote for a split-held compressed Card.** Stated above; the devnet run is the evidence.
8. **The custody guarantee is narrower than for a Core Card.** Stated above.

## Measured

- **Program size:** 679,048 bytes on `main` before (sha256 `cb9501dd…8700`), 705,720 after (+26,672 bytes, sBPF v3). At 5,080 lamports a byte that is about 3.45 SOL of rent before and 3.59 after, so an upgrade extends the allocation by about 0.14 SOL.
- **Compute:** above. The other confirmations are unchanged.
- **Transaction size:** 1,129 bytes for the longest confirmation through the extended table.
