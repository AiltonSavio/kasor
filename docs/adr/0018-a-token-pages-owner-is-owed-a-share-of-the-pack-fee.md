# 0018. A token page's owner is owed a share of the Pack Fee

Date: 2026-12-15

## Context

An App was owed half of Kasor's Pack Fee on every pack ripped through its checkout (ADR 0015). A token's owner who
publishes a page for it had no such share, so nothing but goodwill made them send people to it.

Kasor is paid its 2% Pack Fee in two halves: one when a pack is bought, one only if its Card is sold back. Owing a
partner the whole 1% on every rip leaves Kasor nothing on a Card that is kept; owing it only on a sale leaves the
partner nothing on one.

## The split

Each half Kasor is paid is split down the middle with the partner the pack came through: the App whose checkout it
was ripped in, or the owner of the published token page it was opened from. This replaces the App's earlier rule.

Ben publishes a page for FROG. Ana opens it and rips a $25 Pack: Kasor is paid $0.25 and owes Ben $0.125. Ana sells
the Card for FROG: Kasor is paid another $0.25 and owes Ben another $0.125. Sold, each has $0.25; kept, each has
$0.125. Neither is ever owed a share of a half Kasor was not paid.

## Decision

**Who is owed.** The page's owner at the moment the pack is reserved: the wallet the page then belongs to, which is
the wallet that published it unless a later wallet proved it owns the token and took the page over. Since ADR 0021, only while that owner still controls the token. A session opened
directly for a token, with no published page, owes nobody. The rate is one constant, `PAGE_OWNER_SHARE_BPS`, beside
the App's.

**The record stands.** The rate and the owner are written with the reservation, so unpublishing the page, editing it
or a new owner taking it over changes nothing already recorded. The share is part of Kasor's fee, never more than it.
An owner who rips from their own page is owed nothing for that Pack (ADR 0019, decided 2026-12-15).

**Per reserved pack, not per session.** A session whose pack expired may reserve another, and the first may still be
paid late. The fee is kept on each row of `session_purchases`, so each pack owes the owner it was reserved under.

**When each part is owed.** The rip's part once the pack is paid and delivered; a payment not yet proven or a pack
refunded owes nothing. The sale's part once the pack's session has ended sold, which the checkout reads from the
chain (ADR 0015). A Card kept and sold back elsewhere later is not seen by the checkout and adds nothing. The owner's
own report counts by the same rules and both date a pack by its reservation, so the "Earned" figure an owner sees is
the sum of the operator's record for that owner and page.

**Paid by the operator**, from the operator's record (`scripts/checkout-fees.ts`), which lists each pack and totals by
owner and page: [ADR 0019](0019-partner-payouts-are-signed-by-the-operator-and-recorded-from-the-chain.md) says how a
payout is sent and recorded, and that an owner is owed nothing for a Pack bought from their own page.

## Schema version 5

SQLite cannot change a `CHECK`, so version 5 rebuilds `sessions` in one transaction after a whole copy at
`<file>.v4.bak`: a new `fee_owner` column, set only on a public session with a page and always together with
`pack_fee_bps`. `session_purchases` gains `pack_fee_bps` and `fee_owner`, copied by the binding trigger. Rows from
before owe nothing. The build before this one refuses a version-5 file; as for version 4, the copy is a way back only
until the first write.

## Consequences

- The owner's earnings are public by wallet, as the page's visits and volume already are.
- Changing the constant changes what every recorded pack is read as owing; a different rate for new packs only would
  need the share written with the reservation.
