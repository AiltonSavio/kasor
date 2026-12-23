# Legacy NFT fixtures (ticket 116)

Read-only mainnet dumps; nothing here was sent to any cluster. The programs, policy, treasury, rent vault and the Card `Ev4HXPM5…` (mint, Metadata, MasterEdition) were dumped at mainnet slot 476272171 on 2026-12-01 for ticket 90's LiteSVM proof and copied here unchanged (that proof's manifest is `SPIKE-MANIFEST.json`; it also names the `cc_buyback` program, which the tests now download with `scripts/fetch-cc-buyback.py`). The collection NFT `CCryptWBYk…` (mint, Metadata, MasterEdition) was read with `getAccountInfo` on 2026-12-01; each of its files carries its slot. Files are the flat JSON shape (`pubkey`, `owner`, `lamports`, base64 `data`). What the tests patch is listed in `tests/common/legacy.rs`.

| File | sha256 |
|---|---|
| `mpl_token_metadata.mainnet.so` | `31f0a627dba051a9…` |
| `collection_edition.mainnet.json` | `bd58525e5e55fa36…` |
| `collection_metadata.mainnet.json` | `9b946f1419c0de7d…` |
| `collection_mint.mainnet.json` | `a446f22e4d86963c…` |
| `legacy_edition.mainnet.json` | `4f77d794c887dae6…` |
| `legacy_metadata.mainnet.json` | `c4aa04aaa3ed9925…` |
| `legacy_mint.mainnet.json` | `a7ba9ee3e4925460…` |
| `policy.mainnet.json` | `4a7cfe2572b6602f…` |
| `rent_vault.mainnet.json` | `106443ec8d8768e0…` |
| `treasury.mainnet.json` | `3e7bfb191d3e9672…` |
