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
