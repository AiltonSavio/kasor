---
status: accepted
---

# The room server runs Pack Battles on the same records, and stays behind the program's word

A Pack Battle is two Players, the same $25 Pack twice, and both Cards to the higher insured value. The server that carries a Mystery Pack Room to its end (ADR 0026, ADR 0028) carries a Battle too. There is one runner, one set of records and one restart rule.

## Walk-through

1. Ana presses once and pays 25. Ben joins and pays 25. A Battle has a queue of its own, so neither can be matched into a Mystery Pack Room for the same Pack.
2. The server had asked the Vault for both Packs before Ana's payment was sent, and checked that both came on the same terms. It now pays for both at once, and opens neither until both are paid for.
3. Each Pack is opened. The Vault's Quote for each Card names its Pack: 31.00 for Ana's Card, 22.00 for Ben's. The server brings each to the program as soon as it has it.
4. Until the program holds both values, finalized, the page says only that the Packs are being opened. A single Card, or what the Vault stated for it, would already give the outcome away.
5. The program holds 31.00 and 22.00. Both Cards go to Ana. Ben closed his browser at step 2, and nothing waited for him.

If Ben's value never comes, there is no Battle. The server waits one minute past the last second a value is accepted, because one sent in that second shows up late. Then each Player gets the Card from their own Pack, or its price an hour later.

## Rules

- **The winner is worked out from the program's values and the clock each time.** It is never stored, and never taken from what the Vault said when a Pack opened.
- **What a page is told is as old as the reading behind it.** The cutoff is held against the second the chain was read, so a server that lost its RPC does not call a Battle off over a value that landed meanwhile. The transaction of a single value stays out of the answer too.
- **A missing Quote is asked for every 15 seconds,** not on every step.
- **A value counts wherever the Card is.** A Card sent past its Slot raises an alert, and its value is submitted all the same.
- **A Card with a value is delivered as the program wrote it down,** even when the Vault's own delivery cannot be proved.
- **A Battle scores once both values are in and both Slots are settled.** Each pull counts for the Seat that opened it, whoever won the Card, and also when the Card never came and its Pack's price was paid. The rooms report still counts such a room as recovered. No Battle scores nothing.
- **A Quote that names another Pack stops new Battles.** The mark is kept with the room's record, so a restart does not clear it. Battles both Players paid into go on.
- **Battles have a switch of their own,** `PACK_BATTLES_OPEN`, and it is off. Closing it never stops a Battle both Players paid into. A Player still waiting alone is joined by nobody and gets their Entry back.

## Costs

- Both Players see nothing of the first Card while the second is being opened.
- The server cannot send a Battle's transactions until `@kasor/sdk` can write them. Until then it refuses with `NoBattleInstructions` before anything is signed.
