---
status: accepted
---

# A Pack Split's Seat names its token in the transaction that takes it

Any two token pages' Players may share a Pack Split. A Split keeps one page, its opener's, and `join_split` is sent by the Player's wallet alone, so nothing said which token the other Players play for. A join now carries a memo that says it.

## Walk-through

1. Ana opens a Split on BONK's page and takes Common for $12.41. The server's record names BONK.
2. Ben, on WIF's page, picks the same Pack and question. He is offered Ana's Split and takes Rare for $37.59. His one transaction holds `join_split` and the memo `kasor:split-seat:<split>:1:<WIF's mint>`.
3. The server sees Ben's Seat on the Split's account, reads the Split's transactions, finds the one that took his Seat and reads its memo.
4. Rare is true. The Leaderboard adds the Card's value to WIF, and Ben may sell the Card for WIF.

## Rules

- **Only a Player's own join names their token.** The memo counts when its transaction also holds that Player's `join_split` for that Split and Answer. The Player signs all of it, so nobody else can name or change a token for them. A memo sent any other way is ignored.
- **A join with no memo plays for the page the Split was opened from.** So does one with two memos for the Seat, or one that names something that is not a token. This covers every Seat taken before the memo, and a Player who follows a plain invite.
- **An unread join is not an unnamed one.** Until the server has read a Seat's join, its token is unknown and no logo is shown for it. The handover waits for the winner's at most two minutes, and never within ten minutes of the Split's last deadline. Then the Card is handed over and the Split is stored as `seat-token-unread`, adds nothing to the Leaderboard, and the Card sells for USDC.
- **The token is stored with the finished Split's outcome,** so nothing is read again once the Split is closed.
- **The opener's token is the page's,** which the Split's question hash already covers.

A page's owner is paid nothing for a Split's Card, before and after this.

## Costs

- A look at the chain for each Seat taken: a list of the Split's transactions, and each of those once, twenty at a time from both ends, so others' transactions on the Split do not hide a join. A restarted server reads them again for the live Splits.
- About 110 bytes more in a join. The program is unchanged.
- The token is public on chain, as the Player's Seat is.
