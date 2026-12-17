# 0022. A community's Pulls and Community Firsts are recorded once and are public

Date: 2026-12-17

## Context

A rip from a token page left no public trace of its own. The checkout session knows the token and the purchase; the
purchase knows the Card's address, name, picture and the insured value it was pulled at; the grade is only in the
vault's card record. Nothing joined them, so a page could not show its pulls, a pull had no page or picture to share,
and nothing could say "first Charizard on WIF's page".

Ana rips the $25 Pokémon Pack on WIF's page and receives a Charizard graded 10. Ben rips the same Pack four seconds
later and also receives a Charizard. One of them holds "First Charizard on WIF's page"; this record says which, and
what could ever change it.

## Decision

**A community is a network and a mint.** Pulls and Firsts belong to the token, not to a page id: a page can be
unpublished, republished or taken over by a new owner (ADR 0021) and the token's history must not restart. A token
nobody has claimed has a page, so it has Pulls and Firsts too.

**A Pull.** One row per Pack bought through a public Checkout session whose destination is a token (opened from a
published page or straight from the token's address, ADR 0016) and whose Card the purchase server has marked
delivered (ADR 0002: only on the finalized chain). A session for USDC with no token makes none. Keyed by the purchase
id, unique, so one delivery can never make two; a Card sold and pulled again is a new purchase and a new Pull. It
holds the mint, the page id and revision where there was one, the Pack, the Card's address, name and picture, the
wallet, the delivery time, and the insured value **as the purchase recorded it**. The public card record's value can
differ (a Card pulled at $70 whose public record says $250) and is never used for a First, a headline or a post.

**One social Record file**, stamped with the network, opened with an exclusive lock, with unique constraints on the
purchase id, on a community's sequence number and on each one-time First. It holds Pulls, judgments, and (ADR 0023)
channels and their outbox. The purchase and checkout files are money records: their schemas are not touched, and
they are read only through the running stores' own readers, never through a second connection. The purchase store
gains two readers: its append-only history of delivery events after a point, bounded and indexed, and the full list of
delivered purchase ids for a slow reconciliation.

**The recorder** is one lane on the Node origin. It follows the purchase file's delivery events, and once an hour compares every
delivered purchase against its Pulls, so a delivery written late or behind its cursor is still found. It resolves each to its token
through the checkout's purchase binding, and writes the Pull. A purchase whose binding cannot be read is retried.
Until the mint is known it holds up nobody. Once the mint is known, only that community waits. After a day the
recorder alerts the operator, records the purchase and the reason it was left out, and lets judging go on. A
checkout file restored from an older copy can have lost the binding for good. If the purchase can be read later,
its Pull takes the next place then. It can still land on a round number or beat the biggest pull. Waiting can cost
it a First, since it cannot take one already awarded.

Each turn leaves room for overdue retries and one Card read for the oldest catch-up Pull still waiting for facts.
If a scan or a judgment fails on one purchase, the recorder alerts the operator with its id, sets it aside and
tries it again after a delay. The rest of the batch goes on.

**Award facts.** A typed reader gives the facts a First may rest on, each either known or unknown: grade (a number,
from a grading company on a fixed list), franchise (the Card's own category in its card record, not the Pack's: a Pack can hold other franchises), character (only for Pokémon, from the
species classifier Pack Split's questions already use, which matches whole names against a fixed list), and the
purchase's insured value. An unknown fact earns no First that needs it. Nothing is matched by substring.
Two spellings of a franchise or character that differ only in case, accents or spacing count once. The recorder
uses the species classifier's spelling rules for the comparison and keeps the display spelling in the judgment.

**Judging.** A live Pull has a deadline two minutes after its delivery was seen. A backfilled Pull has a stored
cutoff thirty minutes after it was first queued for facts, however many reads it got. A Pull is ready when its
card record has been read or the deadline arrives, whichever comes first. A fact first seen later is stored and
shown but earns nothing. The purchase already gives the insured value at delivery, so a Pull with no Card facts
can still be the biggest. Among live Pulls the first judged wins.
Judging is one write transaction that claims the unjudged Pull, takes the community's next
sequence number, freezes a snapshot of the facts used, writes the Firsts, and, when a notice is due, writes the event that channels
read (ADR 0023). Either all of it is written or none.

**Community Firsts.** A table of rules, each with an id, a version and the sequence number from which it applies:
first Pack, first grade 10, first of a character, first of a franchise, a round number of Packs (100, 500, 1,000,
then every 1,000), biggest pull so far (strictly greater than the last). A one-time First belongs to the first Pull
judged that satisfies it in that community. A Pull's headline is its highest-ranked First. A rule added later applies
only from its starting sequence and says so in its words where it matters. The rule id and version kept with
each First give its words even after a new version is added. Headlines use the Pack number with its ordinal
ending and show dollars with two decimal places and thousands separated by commas. A community name in a
headline has no control characters, mentions or link prefixes. Runs of spaces become one. A name longer than
32 characters ends with an ellipsis that counts toward the 32.

**The owner's own Packs.** A Pull by the wallet recorded as the page's owner when the Pull is written, whether or not
the page is published then, is shown in the feed and counted, but holds no First of any kind; a round number it lands
on goes to nobody (the same spirit as ADR 0019: no Owner share on your own Pack). A wallet that claims the page
later keeps the Firsts it already holds. Buying
many Packs to be first is otherwise allowed: a First is a purchase record, not a claim about how many people took
part.

**Catch-up.** Each time the recorder starts it stores the time and leaves the original backfill boundary alone.
After downtime or a restore, every unjudged Pull delivered before that start is a catch-up Pull. In each community
these are judged in delivery time order, breaking ties by purchase id, before any live Pull. If Ben's Card record
comes back first but Ana's Pack was delivered first, Ana goes first. A Pull delivered more than ten minutes before
the start makes no notice. A Pull delivered before the Terms said pulls are listed is shown without its wallet
("an early buyer"). It keeps its place and its Firsts, but that buyer was not told.

**What a First's permanence means.** Once written, a judgment is never recomputed, moved or removed by the program:
not when facts arrive late, a rule is added, the page changes owner, or the Card is sold. A Pull's public id is
derived from the purchase id with a server secret, so it is the same after any rebuild. The one case that can change
a First is losing the social file itself: it is backed up with the other Record files every ten minutes, and Pulls
judged after the last backup are re-judged from the purchase file in (delivery time, purchase id) order, which is
normally, but not always, the order they were first judged in. We accept that window rather than make every
judgment wait on an off-machine write.

**What is public.** A community's Pulls and each Pull by its public id: the Card, the facts, the Pack, the headline,
the time and the wallet in short form. The short form is presentation, not privacy: the purchase is on the chain and
the Card's address leads to the wallet. No purchase id, session id, signature or full wallet is in these reads, the
page's metadata or the picture. There is no hide switch (Ailton, 2026-12-17). The Terms say, before a purchase, that
a pull from a token's page is listed on that page for good and may be posted in that community's groups.

## What must be true for this to hold

- The purchase server's "delivered" is final and a delivered purchase is never refunded (both hold in its state
  machine today).
- One recorder per network: the file's exclusive lock refuses a second on the same file, and the deploy runs one
  origin per network. Two origins on separate copies of the files would judge apart; nothing here prevents that.
- Recovery restores the newest money files and never rolls a money file back to match the social file.

## Consequences

- A First cannot be taken by spending more later, nor by the page's owner buying first.
- Unpublishing a page and making a new one does not restart the token's Firsts.
- A rollback to a build without this record leaves the social file unread and harms nothing.
