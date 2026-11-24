Fixtures for the pNFT spike (ticket 34), copied unchanged from the spike's fixtures (the
perp-leg spike) on 2026-11-24. `MANIFEST.json` there is copied here with each file's cluster, slot, owner, size and
sha256; read it for provenance. Notes:
- Re-copied at 06:39 after the first copy: the first binaries were zero-trimmed and did not load in LiteSVM; these are cut at the end of the ELF section-header table.
- The two Metaplex binaries exist for both clusters (`*.devnet.so`, `*.mainnet.so`), at the exact program length (not the
  zero-padded allocation). The tests load the devnet pair by default and the mainnet pair with `PNFT_CLUSTER=mainnet`,
  together with the rule set of the same cluster. The rule set account's address is the same on both clusters.
- The pNFT itself (mint, Metadata, MasterEdition, token account, TokenRecord) is one clean devnet pNFT, `D99iUG9n…`,
  held by `MidJLFXy…`; the tests replace the token account's owner by their own wallet, which is the only patched state
  of the starting position.
- The files are the flat JSON shape (`pubkey`, `owner`, `lamports`, `data` in base64), not `solana account --output json`.
- `cc_lookup_table.devnet.json`: a read-only dump of Collector Crypt's devnet lookup table `HKv5pvGE…` (12 entries, it has
  a live authority, so it is a measurement only). The proof-3 size test resets its slots and compares it with a table of ours.
- Reading a rule set's latest revision: the layout and a tested reader are in `../../pnft_rule_set.rs` (byte 0 key 1; bytes
  1..9 the offset of the revision map; the map is key 1, a `u32` count N, N `u64` offsets; latest revision = N - 1; devnet 3
  revisions so 2, mainnet 9 so 8).
