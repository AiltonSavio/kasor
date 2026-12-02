# Legacy NFT fixtures (ticket 116)

Read-only mainnet dumps. The programs, policy, treasury, rent vault and the Card `Ev4HXPM5…` (mint, Metadata, MasterEdition) were copied unchanged from ticket 90's spike (dumped at slot 476272171 on 2026-12-01; its manifest is `SPIKE-MANIFEST.json`; the Card by `dump-legacy.mjs`). The collection NFT `CCryptWBYk…` was dumped on 2026-12-01 by `spikes/formats/dump-legacy-collection.mjs`; each of its files carries its slot. Files are the flat JSON shape (`pubkey`, `owner`, `lamports`, base64 `data`). What the tests patch is listed in `tests/common/legacy.rs`.

| File | sha256 |
|---|---|
| `cc_buyback.mainnet.so` | `09c66589d9ead5fd…` |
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
