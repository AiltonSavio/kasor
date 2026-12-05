# Compressed Card fixtures

Read-only devnet dumps; nothing here was sent to any cluster. Dumped at devnet slot 528399840 on 2026-12-01 for ticket 90's LiteSVM proof and copied here unchanged. Files are the flat JSON shape (`pubkey`, `owner`, `lamports`, base64 `data`); `asset.json` and `asset2.json` are the DAS `getAsset` and `getAssetProof` answers for two leaves under the same canopy node (161 and 162). What the tests patch is listed in `tests/common/cnft.rs`.

| File | What | sha256 |
|---|---|---|
| `mpl_bubblegum.so` | Bubblegum V2, `BGUMAp9G…` | `6f189a058ce8a21c…` |
| `mpl_account_compression.so` | Metaplex account compression, `mcmt6YrQ…` | `3586e2852ea61311…` |
| `mpl_noop.so` | Metaplex noop, `mnoopTCr…` | `10d275edf5a3181e…` |
| `tree.json` | Collector Crypt's tree `CCTREEA8…` (depth 20, buffer 64, canopy 14) | `4c5b848393aab8de…` |
| `tree_config.json` | its TreeConfig `KUg3yscy…` | `303d02a069a5ca4b…` |
| `collection.json` | the Core collection `CCryptUfe…` with its BubblegumV2 plugin | `139242ee7bbf72ff…` |
| `asset.json` | leaf 161, `3eoiZ9gE…` | `818936433ed0ed9e…` |
| `asset2.json` | leaf 162 | `19ec31265def9b10…` |
