# 0021. Who may claim a token's page

Date: 2026-12-16

## Context

A wallet could design a token's page, and be owed its share of the Pack Fee (ADR 0018), only as the token's metadata
update authority or the creator on its pump.fun bonding curve. That shut out tokens run by a multisig (PENGU's update
authority is a Squads vault) and every pump.fun coin in fee sharing, where the curve's creator is a program address
(about half of graduated coins). It also kept paying a creator after graduation, when pump.fun pays the creator fee to
the PumpSwap pool's coin creator instead.

## Decision

**The controller.** A token's controllers are the addresses the chain names as running it, read fresh on every
write: its update authority (Metaplex metadata, or the Token-2022 metadata extension), unless that is pump.fun's mint
authority or empty; its pump.fun creator, the pool's coin creator once graduated, otherwise the curve's; and, when that
creator is the mint's fee-sharing config, the config's admin (version 2, Active, for this mint, revoked or not). A coin
whose fee goes to its holders, or whose creator is a program, or with no creator left, has no controller: its Packs
still sell from Kasor's own page and nobody is owed the share.

**The proof.** A controller that is a wallet signs Kasor's challenge. One that is a Squads v4 vault names a wallet
with a memo: a finalized, successful transaction in which Memo v2 ran with the vault among its accounts and the text
`kasor:claim:v1:<mint>:<wallet>`. Memo v2 fails unless the vault signed, and Squads v4 signs for a vault only in an
approved, executed transaction, so the multisig's threshold named the wallet. That wallet then signs Kasor's
challenge. Any other program address has no claimant until its program is reviewed.

Ana is one of three members of PENGU's 2-of-3 multisig. She proposes the memo naming her wallet, Ben approves, a
member executes it, and Ana pastes the multisig and the signature into Kasor. Kasor keeps the delegation, and Ana may
publish PENGU's page while the vault is still PENGU's update authority. A newer memo naming Carla replaces her; an
older one, or one in the same slot naming someone else, is refused.

**Owed only while in control.** This changes ADR 0018's "Who is owed": a pack reserved from a page owes the page's
owner only if the owner still passes this rule (the read cached at most a minute), and nobody when they do not or
the chain cannot be read. A multisig that names another wallet, or an update authority that changes hands, stops the
old owner's share at once. What is already recorded stands.

## Creator page file version 2

Version 2 adds `delegations`, one row per (network, mint, vault): the multisig, vault index, delegate, slot and
signature of the newest memo. The build before this one refuses a version-2 file; the migration's copy at
`<file>.v1.<time>.bak` is the way back until the first delegation is written.

## Consequences

- A page published under the narrower rule stays live even if its owner no longer passes: they cannot edit it and,
  from now on, are owed nothing on new packs.
- The entry list of the wallet's own tokens checks without delegations, so a delegate finds a multisig's token by
  pasting its mint.
- pump.fun's programs are upgradable by pump.fun; Kasor trusts the creator and admin fields they hold, as before.
