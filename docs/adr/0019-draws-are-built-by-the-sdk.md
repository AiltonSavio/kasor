---
status: accepted
---

# The SDK builds a Draw for every Card standard

Ana wants to borrow 20 USDC against a pNFT. Before she chooses an amount, the Card screen asks the Attestor about her wallet and Card. The answer lasts 30 seconds in the client data cache, separate from the five-minute Card record. A Loan still needs a fresh preflight and a signature.

The Attestor checks Card lendability again at signing. It passes the resulting standard, Core collection or compressed leaf to `buildDraw`. The SDK selects the instructions and lookup tables together. Core has its own table, pNFT and Legacy NFT share one, and compressed Cards use the compressed table.

This is the sibling of [the Exit builder](0009-exits-are-built-by-the-sdk.md). A Draw can carry a Pack Split seat. The Attestor owns the seat, compiles the whole transaction, checks its size and independently checks the compiled instructions against the request before signing. The SDK returns instructions and tables so the same builder also serves the devnet script. The compiled message for each standard is checked against the per-standard builder.

Deposit stays outside this routing decision. There is no Loan yet and the app already chooses its Deposit in one place.
