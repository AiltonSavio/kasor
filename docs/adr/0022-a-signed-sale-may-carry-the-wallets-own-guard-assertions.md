# 0022. A signed sale may carry the wallet's own guard assertions

Date: 2026-12-18

## Context

The checkout server issues a sale or a swap, the wallet signs it, and the browser posts the signed bytes back
(ADR 0017). The server kept a signed transaction only when its message was byte for byte the one it issued. That
check is what stops Kasor recording, sending or settling a transaction other than the one it built.

On mainnet a wallet may change the message before it signs. The Seeker's Seed Vault wallet raises the compute unit
limit, sets its own unit price and appends three instructions to Lighthouse
(`L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95`): one asserts the wallet keeps a floor of SOL, stays owned by the System
program and holds no data; two assert that a token account keeps a floor amount, stays the wallet's and has no
delegate or close authority. They are the wallet's protection against a transaction that drains it. Devnet wallets add
none, so every sale from such a wallet was refused on mainnet only, and a fresh quote was refused the same way.

Lighthouse has no upgrade authority. Its instructions 2 to 17 are assertions: they read their accounts and either
fail the whole transaction or change nothing. Instructions 0 and 1 write and close its memory accounts.

## Decision

Ana's wallet is handed a sale of seven instructions with a limit of 400,000 units. It signs the same seven with a
limit of 460,000 and three assertions after them. Kasor keeps and sends the bytes Ana signed. If Ben's wallet instead
appended a transfer, changed an account of the sale or put an instruction in front, Kasor refuses and tells him his
wallet changed the sale and nothing was sold.

A signed transaction that is not the issued message is accepted only when all of this holds:

- **Everything issued is there.** The first instructions are the issued ones, one for one and in order: same
  program, same accounts, same data. The message has the same version, blockhash, fee payer and loaded accounts, and
  every issued account keeps its role.
- **The fee may differ within bounds.** The compute unit limit may be any value up to the chain's 1,400,000: a wallet
  that tightens it to what it simulated can only make the transaction fail. The unit price may be any value that
  keeps the priority fee at or under 1,000,000 lamports, the most Kasor itself issues. The SOL check before sending
  counts the extra fee.
- **Only assertions are added.** Every instruction after the issued ones goes to Lighthouse and is one of its
  assertions. An added account is read-only and signs nothing.

Anything else is refused, as before. Position by position is deliberate: the sale's signature check names
instructions by their index, so an instruction in front would break it on chain anyway.

Why this is safe to accept: an assertion can only make the whole transaction fail, so one that lands did exactly what
was issued, and the proof of a sale still reads the chain for the Card leaving and the buyback paying. The wallet has
already signed, so refusing protects Kasor's records and not the buyer.

## Consequences

- The stored, resent and settled bytes are the wallet's signed ones, and its signature names the sale; nothing
  compares them with the issued bytes after acceptance.
- A wallet whose guard is another program, or that uses Lighthouse's memory instructions, is still refused. The
  refusal's record names the program and data of what was appended, so the list is extended from evidence.
- The list holds one program because one was seen. Adding a program needs the same two facts: it cannot be changed,
  and the instructions allowed only read.
