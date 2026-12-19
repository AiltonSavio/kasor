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

- **Everything issued is there.** The issued instructions, compute budget settings aside, come first among the signed
  ones, one for one and in order: same program, same accounts, same data. The message has the same version, blockhash,
  fee payer and loaded accounts, and every issued account keeps its role.
- **The fee may differ within bounds.** Compute budget settings (the unit limit, the unit price and the loaded accounts
  data limit) may sit anywhere, each at most once (amended 2026-12-19: a wallet that puts in a setting the issue lacked,
  swaps their order or adds the loaded data limit was refused before). The compute unit limit may be any value up to
  the chain's 1,400,000: a wallet that tightens it to what it simulated can only make the transaction fail. The unit
  price may be any value that keeps the priority fee at or under 1,000,000 lamports or the most Kasor's own issue could
  pay, whichever is more. A message that sets no unit limit is counted by its bounds: the issued fee as the least it
  can be (no units), the signed one as the most (200,000 units an instruction, up to the chain's most), so the extra is
  never under-counted. The SOL check before sending counts the extra fee. A setting may also be dropped, and with the
  last one the Compute Budget program's key.
- **Only assertions are added.** Every other instruction after the issued ones goes to a guard program trusted on the
  sale's network and is one of its assertions. An added account is read-only and signs nothing. Lighthouse is trusted
  on mainnet only (amended 2026-12-19): devnet's copy at the same address still has an upgrade authority.

Anything else is refused, as before. The issued instructions are compared position by position because the sale's
signature check names instructions by their index. A compute budget setting is no instruction of the sale: it runs
against no account, and a real mainnet sale simulated with a loaded accounts data limit in front of it, its signature
check one place later, still ran whole, and so did one with the setting between that check and the buyback that reads
it (`GUARDS=front` and `GUARDS=between` in `apps/web/scripts/check-sale-one-transaction.ts`, a Core Card). So
settings may sit anywhere (amended 2026-12-19; before, every issued instruction kept its place, budget settings
included).

A refusal also says whether the signed transaction is still this issue: the same blockhash and fee payer, with every
issued instruction other than a budget setting carried unchanged and in order. Then the wallet changed it, and the
answer says so even for a press that carries no approval id (amended 2026-12-19); otherwise it may be an earlier
issue's, and the answer asks for a fresh quote.

The plain sale through Collector Crypt (amended 2026-12-19), the fallback when a sale and its swap cannot share one
transaction, is matched by the vault proxy, not a session: by its message hash, else by this rule against the sales
issued in the last hour with the same blockhash, never guessing between two. Collector Crypt signs that sale as its fee
payer before the wallet does (read on devnet and on mainnet), so a change, even one this rule allows, leaves its signature not
covering the message and cannot land. Such a sale is answered as changed by the wallet and nothing is forwarded. A sale
the rule accepts whose signatures all verify is forwarded as signed.

Why this is safe to accept: an assertion can only make the whole transaction fail, so one that lands did exactly what
was issued, and the proof of a sale still reads the chain for the Card leaving and the buyback paying. The wallet has
already signed, so refusing protects Kasor's records and not the buyer.

## Consequences

- The stored, resent and settled bytes are the wallet's signed ones, and its signature names the sale; nothing
  compares them with the issued bytes after acceptance.
- A wallet whose guard is another program, or that uses Lighthouse's memory instructions, is still refused, and so is
  any guard on devnet. The refusal's record names the program and data of what was appended, so the list is extended
  from evidence.
- The list holds one program because one was seen. Adding a program needs the same two facts: it cannot be changed,
  and the instructions allowed only read. Both are facts about one network's copy.
- A wallet that adds a static account already loaded from one of the issue's lookup tables makes a transaction the
  chain refuses before it runs: the rule cannot see table contents, so it is accepted and then expires unsent, and
  nothing is sold or charged.
