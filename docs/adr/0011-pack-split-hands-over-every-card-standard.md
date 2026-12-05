---
status: accepted
---

# Pack Split hands over every Card standard

Amends ADR 0007 (`confirm_delivery`, `release_late_card`) and ADR 0006 ("A split opens only on a machine whose pulls are at least 98% Core"). Amended by ADR 0012, which adds a compressed Card's confirmation and release and counts compressed pulls in the gate.

## The problem

Ana, Ben, Carla and Dan split the $50 Pokémon pack and pay $50 between them. Collector Crypt issues Cards in three standards: Core, pNFT and Legacy NFT. `confirm_delivery` moves the Card with Core's transfer alone, so when a pNFT or a Legacy NFT comes out nobody wins: the split is reimbursed from Kasor's pool at its deadline ($50 of Kasor's money), and the Card goes to the Treasury through `release_late_card`. That is why a split opens only on a machine whose pulls are at least 98% Core, which hid Pack Split on 9 of 33 devnet packs on 2026-12-04 (`pokemon_50` is 92.3% Core; `eipokemon_1000` is 5.2%).

The Loan side already moves all three standards, one instruction per standard (`reclaim`, `reclaim_pnft`, `reclaim_legacy`...), with the reads and transfers in `pnft_asset.rs` and `legacy_asset.rs`.

## Decision

**One instruction per Card standard, as the Loan side does.** The Core instructions keep their name, accounts and arguments. Four are added:

| Instruction | Arguments | Signers | What |
|---|---|---|---|
| `confirm_delivery_pnft` | as `confirm_delivery`: `answer`, `quote`, `ed25519_ix_index`, `delivery_signature` | the server | decides the split exactly as `confirm_delivery` does, then moves the pNFT from the split's token account to the winner's with Token Metadata's `TransferV1`, signed by the split's seeds, and closes the split's emptied token account |
| `confirm_delivery_legacy` | the same | the server | the same with a Legacy NFT (`TransferV1` with no record and no rule set) |
| `release_late_pnft` | none | any plain wallet, which pays | as `release_late_card`: a Reimbursed split's pNFT goes to the Config's Treasury |
| `release_late_legacy` | none | the same | the same for a Legacy NFT |

A confirmation admits a Card strictly (below); a late release only checks what a Loan's exit checks (the Metadata's address, the rule set it names now, the split's holding), because its destination is fixed to the Treasury and a Card whose rule set changed while it waited must still leave.

The decision part (the server is the split's and the current one, the split is Paid, before `decide_deadline`, the answer exists and the named winner holds it, and for a value question an unexpired Quote of the policy for this Card held by this split whose price falls in the answer's range; the reserve back to the pool, `in_flight` less the pot, the split Done with its Card and true answer) is one function that all three confirmations call. Only the Card's reading and transfer differ.

### What each new instruction reads and refuses

Every check is one the Loan side already makes, by the same function:

- **pNFT** (`verify_pnft`): the mint is a Token-program mint of supply 1, decimals 0, with its MasterEdition as freeze authority; the Metadata is the mint's and says programmable NFT; its collection is Collector Crypt's and verified (`PnftCollectionMismatch`); its rule set is none or the Metaplex Foundation's (`RuleSetNotAllowed`), and the rule set passed is the one it names (`RuleSetMismatch`). The split's token account is the split's associated account, holds exactly 1 with no delegate and no close authority (`CardNotHeldBySplit`, `PnftEncumbered`), and its TokenRecord is unlocked with no delegate (`PnftEncumbered`). The winner's token account and record are the winner's associated ones, either absent or clean (`WrongDestinationToken`).
- **Legacy NFT** (`verify_legacy`): the mint is a supply-1, decimals-0 mint whose MasterEdition is mint and freeze authority; the Metadata says non-fungible, with no programmable config and no collection details, and its collection is Collector Crypt's and verified (`LegacyCollectionMismatch`). The split's associated token account holds exactly 1, is not frozen and has no delegate or close authority (`CardNotHeldBySplit`, `LegacyCardFrozen`, `LegacyEncumbered`). The winner's associated token account is absent or the winner's, initialized (`WrongDestinationToken`).
- The server (or the late release's payer) must be a plain wallet (`PayerNotPlainWallet`): it pays for the winner's token account and TokenRecord and receives the rent of the split's emptied token account and record.

A Card of the wrong standard is refused by the reading (`NotACoreAsset`, `WrongPnftAccount`, `NotAProgrammableNft`, `WrongLegacyAccount`, `NotALegacyNft`), so the server cannot route a Card through the wrong instruction.

### What does not change

- No account layout changes. `PackSplit.card` already holds an address; for a pNFT or Legacy NFT it is the mint. Splits open today, on devnet, keep working, and no migration is needed.
- `confirm_delivery` and `release_late_card` keep their accounts and arguments, so a server built before this change still sends them correctly. The new IDL is a superset.
- The trust is the one ADR 0007 states: the server names the Card from the finalized delivery transaction carrying the split's memo; the program checks the split holds it now and, for value questions, that Collector Crypt's Quote agrees.

### Transaction size and compute

A pNFT confirmation names 23 accounts, plus the Quote's Ed25519 instruction on a value question. The server always signs and pays (no separate fee payer) and sends it as a version 0 transaction through the Pack Split lookup table, extended once with what every pNFT and Legacy confirmation shares: Token Metadata, Auth Rules, the Foundation rule set, the Associated Token program, the System program and Collector Crypt's policy (`getSplitHandoverTableAddresses`, `apps/web/scripts/extend-split-table-devnet.ts`). The longest confirmation the program accepts (a 256-byte Quote memo, every number at its widest) is 1,173 bytes for a pNFT and 1,103 for a Legacy NFT; without the extension the pNFT one does not fit (`apps/web/test/pack-split-handover-size.test.ts`). The SDK builds every confirmation and release (`getConfirmDeliveryInstructions`, `getReleaseLateInstructions`): the compute budget first, the Ed25519 instruction's index taken from where it lands.

### The gate

ADR 0006's "at least 98% Core" becomes "at least 98% of pulls a split can hand over". The share is the checked-in verdict that counts Core and pNFT Cards (`splitHandoverShare`); it counts a Legacy NFT against the share, so it under-counts, never over-counts. A compressed NFT counts against it, and a machine where one was seen has no share. On devnet on 2026-12-04 that opens eight of the nine packs the Core rule shut; `eipokemon_250` stays shut (2 of its last 50 pulls were compressed), as does `onepiece_250`, which is not offered.

## Options considered

**One instruction with the standard as an argument.** `confirm_delivery(standard, ...)` with the pNFT and Legacy accounts as optional accounts. Rejected:
- it changes the Core instruction's arguments and accounts, so the server running today breaks at the upgrade and the IDL is not a superset;
- ten optional accounts with a branch on an argument means every combination (a pNFT argument with Core accounts, a missing record) needs its own refusal and its own test, where separate instructions get fixed, Anchor-checked account lists;
- the Loan side made the other choice (ticket 116), and its per-standard tests, the `every_card` pattern and the SDK's builders follow it.

It would be smaller. The size and upgrade cost of the chosen design are measured below.

**`remaining_accounts` for the transfer.** Rejected for the same reasons, and because unchecked trailing accounts are the shape audits flag.

## Cases accepted, stated plainly

- **The server names the Card, for every question.** ADR 0007 states it for derived questions; it holds for value questions too. A Quote proves the price of the Card the server named, not that it is the pack's: a Card donated to the split could be named in place of the pull. The program checks only that the split holds the Card now. The server takes it from the finalized delivery transaction carrying the split's memo, and the outcome it records names the Card, its standard and the answer, so every confirmation can be checked afterwards.
- **A winner can refuse the Card.** `join_split` can be called from another program, so a holder can be a PDA the rule set refuses, and any holder can make their own token account for the mint unusable (a delegate on it) once the pull is on chain. The confirmation then fails, every stake comes back at the deadline, and the Card goes to the Treasury. The holder gains only when the Card is worth less than their own stake, and Kasor's loss is the pot less the Card's value, inside the in-flight cap. A Core Card cannot be refused this way. Accepted for devnet; a decided split that keeps the Card for the winner to claim would close it.
- **A frozen or encumbered Card.** Collector Crypt's deliveries carry no delegate, lock or freeze. If one ever does, the confirmation is refused and the split is reimbursed. A frozen Legacy NFT then cannot be released either and stays in the split; the pot was already reimbursed.
- **Leftovers after Done.** `close_split` closes the split, its escrow and its reserve; a second Card someone sent to the split stays there for good, as with a Core Card before.
- **Rent.** The server pays for the winner's token account and TokenRecord (2,545,080 lamports at mainnet's rent) and gets back the split's, which Collector Crypt's delivery paid for: Token Metadata closes the split's TokenRecord to the payer and the program closes the emptied token account to it (`tests/pack_split_pnft.rs` checks the server's balance to the lamport).

## The cross-lab review (Codex, 2026-12-04): build with listed changes

Verdict: keep one instruction per standard and the Core interface. Each objection and its answer:

1. **The source is a program-owned split; the rule set could refuse it.** The LiteSVM tests move a pNFT out of a real PackSplit PDA with the real Token Metadata, Auth Rules and Foundation rule set, to a winner and to the Treasury, and the devnet run does it with a real pull.
2. **The server rejected or mislaid valid deliveries.** The runner now reads the Card's standard on chain (`splitCardOf`), confirms through its instruction, reads a late pNFT or Legacy NFT through the split's token account, and alerts `split-card-unsupported` for anything else. The gate opened only with this.
3. **The longest transaction did not fit.** The server always pays, the table is extended, and the longest one is measured in a test (above).
4. **A donated Card and a compromised server; a winner who refuses.** Stated above; the outcome now records the standard.
5. **Admission and recovery differ.** Late releases check only what a Loan's exit checks.
6. **A discriminator does not authenticate a standard.** Each confirmation reads its Card fully (`verify_pnft` with the collection and rule set, `verify_legacy`), and the tests name a Core asset, a pNFT and a Legacy NFT to each other's instructions.
7. **Atomicity.** The Card moves and its source token account closes in the same instruction that returns the reserve and takes the pot out of flight once; the deadlines stay disjoint.
8. **Compute.** Measured for the whole instruction (below).

## Measured

- **Program size:** 637,000 bytes on `main` before (sha256 `99c4577c…994c`), 679,048 after (+42,048 bytes, sBPF v3). At 5,080 lamports a byte that is about 3.24 SOL of rent before and 3.45 SOL after, so an upgrade extends the allocation by about 0.21 SOL and puts the new buffer's rent in flight (refunded).
- **Compute units** (LiteSVM, the real Token Metadata, Auth Rules and Foundation rule set; `CU_REPORT=1`): `confirm_delivery_pnft` 246,000 to 249,000, `release_late_pnft` 214,000, `confirm_delivery_legacy` 115,000 to 117,000, `release_late_legacy` 93,000, `confirm_delivery` (Core) 52,000 to 55,000. The SDK asks for 400,000, 300,000 and 200,000.
- **Transaction size:** the longest confirmation is 1,173 bytes (pNFT) and 1,103 (Legacy NFT) through the extended table.
