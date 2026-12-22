---
status: accepted
---

# A signed Entry takes the Seat in a Mystery Pack Room

A Player used to sign a message to reserve a Seat, wait for the other Seat to be reserved, and only then sign the payment. Now the payment is the reservation: one press and one signature each. The rooms program always allowed this. `open_room` names only the first Seat, and `join_room` brings the second (ADR 0026).

## Walk-through

1. Ana presses "Invite a friend for 37.50". The server picks a room id and an invitation secret, writes `open_room` for her and hands it over with a sealed draft. It keeps nothing: no room, no Seat, no Pack asked of the Vault.
2. Ana signs. The server checks the draft's seal, that the transaction is the one it wrote plus only what a wallet may add, and her signature. Then it takes the Seat, asks the Vault for both Packs, signs, saves and sends. Her invitation link works at once.
3. Ben opens the link and presses "Join for 37.50". The server checks the invitation before it writes `join_room`, and checks it again, with the room's state on chain, before it signs.
4. Had Cat signed for the same Seat a moment later, the server would not have signed hers. She is told the Seat was taken, and nothing leaves her wallet.
5. Had nobody come, Ana's 37.50 goes back 30 minutes after it arrived, or as soon as she asks.

## Rules

- **Nothing unsigned holds anything.** The draft travels in the page, sealed with a key the server makes when it starts. A restart makes unsigned drafts useless; the Player presses again.
- **Only a paid room is offered to others.** The public queue gives the oldest waiting room whose first Entry was sent and that has more than a minute left. A private room is never in it.
- **A payment for a new room never joins one, and the reverse.** If a public room was paid for while a Player was signing to open their own, theirs is refused uncharged and the next press joins the other.
- **A payment that cannot land frees its Seat.** For a second Seat the room goes on waiting; for a first Seat the room ends.
- **A payment in progress keeps its Seat.** Between the signature and the saved Entry the server waits for the Vault. In that time the same wallet's other payment is refused, and the server looks at the Seat again after saving the Entry and before sending it.
- **A room's first Entry waits alone.** The page says so before the press, with the 30 minutes, and offers it back while the Player waits.

## Costs

- A first Player's money waits before a second Player exists. The old order avoided that at the price of a second press for each.
- The server pays the rent of a room that one wallet can open and leave. Before, that took two wallets. On devnet this is accepted; a mainnet room needs a limit on it first.
- A payment is tried against the network before it takes a Seat, but it can still fail to land: its Player can let it run out, or move the USDC away. The next public Player is then told to wait, for up to about a minute, until the chain shows it expired. Nobody pays for it. It is accepted on devnet; for mainnet, a room not on chain yet should not hold the public queue.
- A server that takes Entries refuses the old signed reservation, so a page opened before this change has to be loaded again. A Seat reserved before the change is never offered to anyone and gives way when its Player pays.
