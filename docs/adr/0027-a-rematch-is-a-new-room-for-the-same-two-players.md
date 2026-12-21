---
status: proposed
---

# A rematch is a new room for the same two Players, and room measures are read from the records

Ana played for BONK and Wil for WIF. Ana's Pack gave a Card insured for $18 and Wil's one for $46. Ana sends the result's link to her group: it shows both Cards and what each token gained, and anyone may open it. She taps Play again, sees today's entry (37.50, or what it costs now) and signs. That makes a second room with an id of its own, held for Wil alone. Wil opens the same result, or the link Ana sent, taps Play again and signs too. He still plays for WIF. If they had both tapped at once they would have met in the same room.

## Decision

1. **The result link is `/games/results/<room id>?seat=<0|1>`.** It is read from two records that share the room id: the room (`rooms.sqlite`) and the board's evidence (`board.sqlite`). Nothing is copied. A room id opens no seat: a private room needs its invite secret, which is never in this link or in any read, and a rematch needs the other Player's wallet signature.
2. **A rematch names its previous room.** `reserve-room` takes `kind: "again"` with `again: <previous id>`. The server accepts it only from a wallet seated in that room, only once the room has finished, and only with the mint that wallet's Seat had there. It has no invite secret: the second Seat is taken by the other wallet's own signature.
3. **One open rematch per pair's last game and terms.** A link to an older game of the same pair leads to the rematch of their latest finished one, so an old link and a new one cannot leave each Player waiting in a room of their own. Two Players who ask at once are given the same next room id before either signs, as public matching does. The reservation then looks again for an open rematch while it holds the write lock. A signature that names any other room is refused (`RoomChanged`) and signed afresh. A rematch whose prices are no longer current is not joined; a new one is made. A Seat the wallet holds elsewhere for the same Packs is answered `AlreadyReserved`, never passed off as the rematch.
4. **Prices are quoted afresh.** The signature covers the hash of the current terms. A changed price answers `TermsChanged` and shows the new entry before anyone signs again.
5. **Finished is read, not written.** A room whose board evidence says it ended reads as `finished`, whatever its reservation's cutoff did, no longer holds its Players' Seats and cannot be left, so both keep their rematch. There is no second record to fall out of step after a crash.
6. **Measures are derived, not counted.** `rooms.sqlite` version 2 adds only what is lost otherwise: when both Seats were first taken and the previous room (`facts`), how each wallet came to a room and whether it signed as test traffic (`joins`, kept when it leaves), the first time each wallet opened an invitation (`opens`), and a daily count of Games visits with no identifier (`visits`). Whether a room was delivered or recovered is read from the board's evidence each time, so a reversed result leaves the numbers too.
7. **Which Card is whose.** The board's evidence may carry each Pack's `seat`: the place in the room's `seats` list the Assignment gave it to. Once written it does not change. Without it a room of one mint shows both Cards and gives them to nobody.

| Word | Meaning |
|---|---|
| Filled | Both Seats were first taken. While rooms are unpaid this is the lock's stand-in. |
| Delivered | Every Card of the room was handed over, whether or not its insured value is verified |
| Recovered | The room was unwound, or a Seat was paid its Pack's price. It stays recovered if the Player later swaps that back for the Card, as it stays unscored on the board. |
| Invited completion | Of wallets that opened an invitation before their first delivered game, those whose first delivered game was one they were invited to |
| Source of a first game | How the wallet first came to a room: it made the link, followed it, or was matched. A rematch keeps the source its Seat had in the game before it. |
| Time to recovery | From both Seats being taken to the end of a recovered room, over those whose end has a time |
| Expired | Created rooms whose time ran out with one Seat taken. They have one token, so this share is by path and not by same or mixed token. |
| Rematch rate | Of pairs whose first delivered room is at least 24 hours old, those that had another delivered together within those 24 hours |

## Consequences

- An invitation's opening is claimed by an unsigned wallet address, since asking for a signature to look at a link would cost more openings than it would verify. It counts only with the invitation's secret. A joiner's opening is recorded from the signed reservation. So someone holding one invitation can invent wallets that opened it, 30 a minute from one address, and pull the invited completion rate down. They cannot raise the completions, which need a signed Seat and a delivered game.
- Test traffic is what a signed reservation says it is: an automated browser, or one opened once with `?traffic=test`. It is marked on that reservation, so a wallet's earlier real games stay real. A room made by a test wallet, or with one in a Seat, is reported apart and does not use up anyone's first game.
- An older build refuses a version 2 file. A rollback restores the copy the migration writes beside it.
- Rooms made before version 2 have no facts and are not reported.
- A funded room must refuse a leave and keep its Seats' order from the moment money moves: `seat` points into that order.

## The reviews

The other lab's model argued against the first draft (2026-12-21, "change first"). Taken from it: `finished` as a state of its own, the second look for an open rematch, `AlreadyReserved`, keeping `seat` through later evidence, checking a file against the schema of its own version, and one signed `joins` row per wallet in place of a room's `host` and a list of test wallets, which would have rewritten history. Not taken: writing the released Seats down when a game ends, since nothing is written then (5).

A second review, of the code, proved four faults that are fixed and tested: two rematches from an old and a new link, an invited Player uncounted after an unwound first room, two test wallets that left counted as real, and a finished room that could still be left.
