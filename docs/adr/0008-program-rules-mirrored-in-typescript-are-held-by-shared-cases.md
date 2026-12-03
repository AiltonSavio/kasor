---
status: accepted
---

# A program rule mirrored in TypeScript is held to the program by shared cases

The Attestor and the app must know what the program will answer before a Player signs: the fee and Deadline of a Draw, and whether a Settle is allowed at a price. Those rules were copied by hand from `engine.rs` and `rules.rs` into the Attestor, the Settle Bot and the app, and nothing failed when a copy drifted. Decided by Ailton on 2026-12-03: each such rule is written once in the SDK, and one file of cases (inputs, and the expected result or the program's error name) is run by both a Rust test and a vitest test.

## Walk-through

1. Ana asks to borrow 20 USDC against a Card with a 38 USDC Buyback Price, 50 hours before her Buyback Window ends.
2. The app shows her a 0.20 USDC fee and a Deadline. The Attestor checks the same numbers before it co-signs. The program computes them again when the Draw lands.
3. All three must agree to the micro-USDC and the second. If the program's rounding changed and the Attestor's copy did not, Ana's Draw would be refused on chain after she signed, or co-signed at terms she was not shown.
4. With shared cases, the case "principal 20.000001, fee 100 bps" expects a fee of 0.200001 in one file. The Rust test and the TypeScript test both read it. A change to the program's rule fails the TypeScript side until the SDK follows.

## What this covers

- The Draw plan: every check in `engine::plan_draw` (the Quote's expiry, the Buyback Window, the Deadline, the smallest Draw, the share, the Loan cap, the total cap, the fee and its ceiling), and the largest Draw a Player may be offered, which answers the reverse question from the same limits.
- The Settle rule in `rules.rs`: the Floor, the Recovery Time and covering the debt.
- Any later rule the SDK restates from the program.

A refusal is named by the program's error name. A caller with its own vocabulary, such as the Attestor's refusal reasons, maps from it in one place.

## Consequences

- A rule that reads the clock is split in the program into a thin function that reads it and an inner one that takes the time, so the cases run in a plain Rust test without a VM. No account, seed or instruction changes.
- Checks only one caller makes (the Attestor reading the Pool's funds, its per-standard gates) stay with that caller and are not part of the mirror.

## Considered options

- **Parse constants out of the Rust source**, as `hardBounds.ts` does. Kept for constants; it cannot check arithmetic or the order of checks.
- **Drive every case through the real instruction in LiteSVM.** Rejected as the parity check: each case needs a Card, a Custody and a signed Quote, and the suite is slow. The LiteSVM tests of `draw` and `settle` stay as they are.
