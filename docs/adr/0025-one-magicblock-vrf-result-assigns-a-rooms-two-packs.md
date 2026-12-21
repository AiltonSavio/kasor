---
status: proposed
---

# One MagicBlock VRF result assigns a Mystery Pack Room's two Packs

Devnet pilot. Proposed with its first working proof; nothing here is approved for mainnet or for paid rooms.

## Walk-through

1. Ana and Ben take the two Seats of a room. The room lists One Piece Calm Sea (`eionepiece_25`, $25) first and One Piece Trade Wind (`eionepiece_50`, $50) second. Each would pay 37.50 USDC, half of the 75 the two Packs cost.
2. `freeze_roster` writes the Roster to the room's Allocation: the room id, both Seats (Player and mint), both Packs with their prices, the entry, the rule version and a Cutoff ten minutes ahead. It stores the Roster's SHA-256 hash. No instruction changes a frozen Roster.
3. `request_assignment` asks MagicBlock's VRF program for one result. The request carries the Roster hash as its seed, and names the callback, the Allocation and, as callback arguments, the room id and the hash again. The Allocation becomes `requested`, so a second request is refused.
4. About three slots later MagicBlock's oracle answers. The VRF program checks the oracle's proof and calls `accept_assignment` on the rooms program, signing as its identity for this program. The program checks that signer, that the room and hash handed back are the Allocation's own, that the room is still `requested` and that the Cutoff has not passed. It stores the 32 bytes and one bit: the lowest bit of the first byte.
5. Bit 0 gives the first Pack to the first Seat: Ana gets Calm Sea and Ben gets Trade Wind. Bit 1 reverses the pair. Each bit hands out each Pack exactly once.
6. Had no result been accepted by the Cutoff, anyone could call `expire` one second later. An expired room takes no result and no request.

On devnet a request cost about 24,000 compute units, and the callback used 8,753 of the 268,865 the oracle's transaction left it.

## Decision

A separate Anchor program, `kasor_rooms` (`82mt8coD…m1HM`), holds this. The lending program is untouched: it is live on mainnet, and a pilot must not add to its size, its dependencies or its upgrade risk.

| Instruction | Signer | What |
|---|---|---|
| `freeze_roster(terms)` | any wallet, which pays the rent | creates the Allocation at `["allocation", kind, room]`; only a Fixture roster (`kind` 0) is accepted |
| `request_assignment(terms_hash)` | any wallet, which pays | refused unless `terms_hash` is the frozen Roster's and at least 60 seconds remain before the Cutoff; sends the one request to MagicBlock's base-layer queue |
| `accept_assignment(randomness, room, terms_hash)` | the VRF program's identity for this program | the callback; accepted once, while `now <= cutoff` |
| `expire()` | none | only while `now > cutoff`, and only before an Assignment |

The request and the callback's signer are written in the VRF program's wire format (its SDK 0.18, scoped identity, regular priority). The SDK crate is not a dependency: it would bring Solana 3 crates into a workspace whose lending program must build to the same bytes on every machine. `tests/assignment.rs` pins the request byte for byte, and the devnet runs prove the format against the real program.

### What makes the checks hold

- **A changed Roster.** The Roster is written once. A request names the hash the caller saw (`RosterChanged`), and the result must hand the same hash back (`WrongRoom`).
- **Another room's result.** The callback's room id and hash must be the Allocation's (`WrongRoom`).
- **A result nobody asked for, a second result, a second request.** The state moves frozen → requested → assigned or expired, one way (`NotRequested`, `AlreadyAssigned`, `AlreadyRequested`, `AlreadyExpired`).
- **Anyone but MagicBlock.** The callback's first account must sign and must be the VRF program's address derived from `"identity"` and this program's id (`NotTheVrfProgram`). Only the VRF program can sign as it.
- **A Cutoff too near.** A Roster freezes only with its Cutoff 60 seconds to an hour ahead (`CutoffOutOfBounds`).
- **The Cutoff.** A result is accepted while the program's clock is at or before the Cutoff (`PastCutoff`); `expire` needs the clock past it (`CutoffNotReached`). One transaction sees one clock, so only one of the two can ever land.
- **A Fixture roster.** Its `kind` is part of its address and of its hash. `purchasesUnlocked` in the SDK allows only listed kinds, and the list is empty.

### Proving an Assignment from the chain

`readAssignmentProof` in the SDK reads the Allocation and the transactions that touched it and checks five things: the Roster hashes to what was frozen and sits at its own address; exactly one request to the VRF program carries this room and Roster; exactly one delivery, signed as the VRF program's identity, carries the result the account holds; the result came after the request and by the Cutoff; the bit follows from the result. `assignments` is present only when all five hold. A screen or a demo that cannot get a verified proof has nothing to show and must make no claim.

`pnpm --filter @kasor/sdk devnet-room-assignment` runs a Fixture roster end to end on devnet; given a room id it only reads.

## What this does not decide

- **Paid rooms.** No funds move here. Binding a funded room needs its own instruction, an authenticated funding record that can request once, and its own Roster kind. It must not reuse the fixture kind.
- **Who may freeze.** Anyone can freeze a Fixture roster for any room id, so a known room id can be taken first. That is harmless for a fixture and must not be true of a paid room.
- **Purchases and delivery.** The Vault opens each Pack outside MagicBlock.

## Trust and limits

- **The oracle can withhold.** MagicBlock's oracle cannot choose the result, but it sees it before delivering and can decline to deliver. A room it never answers expires. So an expired room is refunded and never drawn again for the same Seats; a pattern of expiries is a signal to watch.
- **The proof trusts two programs.** The reader checks that the VRF program delivered the result. It does not re-verify the oracle's proof bytes, and it trusts the rooms program's own checks. Both programs are upgradeable; the rooms program's upgrade authority is a throwaway devnet wallet.
- **One request, no retry.** A room asks once. A request must leave the oracle 60 seconds before the Cutoff (`TooLateToRequest`), about fifty times the three slots it took on devnet, so nobody can spend the room's one request in its last second. MagicBlock still drops a queued request after 120 seconds, and a room it does not answer expires.
- **History.** The reader pages through at most 5,000 transactions of an Allocation. A proof that must outlive more keeps its two signatures.

## Considered options

- **Instructions in the lending program.** Rejected: it grows a mainnet program for a devnet pilot.
- **MagicBlock's SDK macros.** Rejected for now: the dependency weight above. The wire format is small and pinned by tests.
- **A server-side random draw, or a draw in the browser.** Rejected by the spec: no host may control the outcome, and there is no local fallback.

## Review

A fresh reviewer from another lab argued against this design before the final build. Taken: a Pack's code must be written one way (visible ASCII, zero padded), because two different codes could read as one; the Roster kind joined the address seeds; the purchase guard became an allow-list; the proof reader no longer depends on which program made the outer call, and it pages. Recorded above as limits or as rules for paid rooms: withholding by the oracle, squatting a room id, one funded match getting two Allocations, and the 120-second queue.
