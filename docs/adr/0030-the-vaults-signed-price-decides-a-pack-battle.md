---
status: accepted
---

# The Vault's signed price decides a Pack Battle

Devnet pilot, test USDC. Nothing here is approved for mainnet. A Pack Battle is a funded room (ADR 0026) of the same Pack twice, in the same program and the same `Room` account. There is no draw: the higher value takes both Cards. Everything not said here is as in ADR 0026.

## Walk-through

Ana and Ben each have 100 USDC. The Mystery pool holds 300.

1. Ana opens a Battle on a $25 Pack and pays 25. Ben joins and pays 25. Each has 75. The pool sets 50 aside and reads 250.
2. Kasor's server pays the Vault for both Packs. The second payment must carry the same machine terms as the first. It starts the Battle and fixes both times.
3. Ana's Pack gives a $31 Card and Ben's a $22 Card. Anyone brings the Vault's signed price for each, and the program writes 31.00 and 22.00.
4. Ana has won. Anyone can send her both Cards, and each one sent returns 25 to the pool.
5. Ana ends with 75 and both Cards, Ben with 75 and none, the pool with 300.

If Ben's Pack never opens, no price exists for it. Past 2 h 15 min there is no Battle: Ana gets her own Card, and an hour later Ben is owed 25.

## Rules

- **A value is the Vault's signed price for the Card a slot's Pack gave, wherever that Card is.** The program builds the price's memo itself, from the Pack id the slot kept when it paid: `<id>:buyback`. A price for any other Pack's Card has another memo, so its signature does not match.
- **The first value written stays.** A price's own expiry is not checked, because nobody is asked to pay it.
- **The higher value has both slots. Equal values leave each seat its own.** One base unit is enough.
- **A slot gives its assignee the Card, or its Pack's price if the Card was neither sent nor held in time.** Never both. A held Card (ADR 0026) counts as sent: it is fixed for its winner and never pays cash.
- **Two times, fixed at the second payment:** values until 2 h 15 min, Cards until 3 h 15 min. A Battle decided in the last second still has an hour to hand over.
- **A value missing past its time means no Battle.** Each seat has its own slot.
- **The assignee is worked out each time from the values and the clock.** It is never stored, no instruction names it, and an unwound Battle has none.
- **A slot with a value hands over the Card that value names and no other.** That holds for the Treasury too. Anyone may deliver such a Card; a hold stays with the server and the assignee.

## Packs below a 100% buyback

A Battle takes any Pack up to $250, whatever its buyback rate. The signed price is the Card's insured value times that rate, rounded to the cent (half up). Screens call it the Buyback Price, because below 100% it is not the insured value.

Ana and Ben each open a $50 Pack with an 85% buyback. Ana's Card is insured at $31.00 and signed at 26.35, Ben's at $22.00 and 18.70. Ana wins, and the screens show $26.35 and $18.70.

- **Rounding never turns a winner round, but it can make a tie.** At 85%, Cards insured at $23.50 and $23.51 are both signed at 19.98, so each Player keeps their own. At $23.51 and $23.52 the prices are 19.98 and 19.99, and the second wins.
- **A rate that changes between the two Packs is not seen by the program.** The Vault's terms hash covers the machine, the pool version and the odds, not the buyback rate, and the Vault does not say when it fixes the rate. Kasor asks for both Packs together before anyone pays, so the gap is seconds. If the two prices are signed at different rates, the higher price still wins, and it is the one on the screen.
- **The Leaderboard adds insured values, not prices.** Kasor's server takes the value the Vault stated when the Pack opened, and only if that value at the room's kept rate gives the signed price. One that does not is never added: the Battle stays pending there, and the server alerts `room-value-unverified` after an hour. Its Players wait for none of this.

## Account and instructions

`Room` stays 926 bytes. The first 17 of its 64 spare bytes became `mode` (0 Mystery, 1 Battle) and `values` (two `u64`, 0 is none), so every older room reads as a Mystery Pack Room. `RoomState` gained `Battle` (5). A Battle has no Allocation, and passes the program's own address where one is listed.

| New instruction | Signers | Data |
|---|---|---|
| `open_battle` | seat 0, server | room id, Pack, the seat's token mint |
| `join_battle` | seat 1, server | the seat's token mint |
| `record_value` | none beyond the fee payer | slot index, the signed price without its memo, the position of the Vault's Ed25519 instruction |

A Player signs `join_battle` or `join_room`, never one for the other, so their signature says which kind of room they meant.

## Every ending

Balances once everything owed is paid. "Loss" is Kasor's, before any refund from the Vault. "Sent" includes a Card held for its assignee.

| Ending | Ana | Ben | Pool | Loss |
|---|---|---|---|---|
| Either value is higher, or equal, and both Cards are sent | 75 | 75 | 300 | 0 |
| Ben's Card is elsewhere, and higher | 75 | 100 | 275 | 25 |
| Ben's Card is elsewhere, and lower | 100 | 75 | 275 | 25 |
| Ana wins and neither Card is sent in time | 125 | 75 | 250 | 50 |
| Ben wins and neither Card is sent in time | 75 | 125 | 250 | 50 |
| Nobody joins, or neither Pack is paid for | 100 | 100 | 300 | 0 |
| One Pack paid for, the other not | 100 | 100 | 275 | 25, less that Card if its Pack was opened |
| No Battle, both Cards sent | 75 | 75 | 300 | 0 |
| No Battle, Ben's Pack never opened | 75 | 100 | 275 | 25 |
| No Battle, neither opened | 100 | 100 | 250 | 50 |

## Trust that remains

- **The Vault** picks both Cards and signs both prices. It could decide any Battle.
- **The Vault does not promise the memo's format.** If it changes, prices are refused and Battles end as no Battle.
- **The first price brought decides.** If the Vault signed two different prices for one Card, whoever sends `record_value` first picks between them. Kasor's server brings each price as soon as it has it.
- **Kasor's server** orders the Packs. It could leave one closed after seeing the other's Card, or not pay for the second one. It cannot name a winner.
- **The program cannot see which machine a Pack came from.** It checks that both came on the same terms and at the same price. If the Vault changes the terms between the two payments, the second is refused and the room unwinds with one Pack paid.
- **Silence voids a Battle.** If nobody brings the values in time, each seat keeps its own slot. Either Player can break it from their own browser, as below.

## A Player can finish it

Three minutes after the second payment, and until the value cutoff, the room's page offers either Player "Finish this Battle". It reads the room from the network, opens both Packs, and has the Player's wallet sign two transactions: both values, then both Cards to the winner. The program refuses whatever was done already, so pressing it while Kasor's room server works changes nothing. With both values in, it stays after the cutoff as "Send the Cards", until the Slots' limit: a Card not sent by then is paid at its Pack's price. A Card too big to share a transaction gets one of its own. A phone's wallet app opens only from a tap, so there each approval waits for its own.

What it needs, with the room server down:

| Needs | Comes from |
|---|---|
| The page | Kasor's Worker, not the room server |
| Reading the room, sending transactions | an RPC, through the Worker where the build says so |
| Opening a Pack and its signed price | the Vault, through `/api/battle-price` on the Worker: the Vault answers no other site's browser. The route keeps nothing and signs nothing, and asks only for a Battle that is late and still waits for that value |
| The Player's wallet | 0.01 SOL: the fees, and the deposits of the accounts that take the Cards |

So it covers a stopped room server, not a stopped Kasor. If the Worker is down too, anyone can still send the same instructions from a script. A Player also needs the room's address in their browser: with the room server down, Games cannot find it for them. A Card its winner's own token account refuses is not held from here; that stays with the server.

## Costs

- `open_battle` is 650 bytes in a transaction, `join_battle` 776 and `record_value` 620, of 1,232.
- `compensate` and `give_up` take the Allocation as optional now. Its place in the list is the same, so transactions written before Battles still work.
