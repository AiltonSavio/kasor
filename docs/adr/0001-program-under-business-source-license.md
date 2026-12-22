---
status: superseded
---

> Superseded on 2026-12-22 by [ADR 0031](0031-all-of-kasors-code-is-mit.md): all of Kasor's code is MIT.

# The program is source-available under BSL 1.1; the SDK and the Settle Bot are MIT

The program holds Players' Cards and lends the Pool's USDC, so anyone must be able to read it and check that the deployed program matches the source. It is also small, and nothing ties a Player to our app, so a larger venue that already sells packs could lift the code and offer the same Loan. We publish the program under the Business Source License 1.1 with a change date of 2028-12-08, two years after its planned publication, when it becomes MIT. The SDK and the Settle Bot are MIT from the start: the SDK so that other apps can build on the program, the Settle Bot so that anyone can run one if ours stops, since anyone may Settle after a Deadline.

The web app and the service are published with them. The service, which holds the Attestor beside the Settle Bot, is MIT: a borrower should be able to read how the Attestor checks a Buyback Window before it co-signs, and it is useless without a key the program's Config names. The web app's own code is under BSL 1.1 with no production grant and the same change date: it is the product's front end, anyone may read and run it locally, and running it for the public needs our permission until it becomes MIT. Artwork and third-party material are outside both licences (`NOTICE.md`).

## Considered options

- **MIT for everything.** Simplest, and the usual choice for a hackathon entry. Rejected because it hands a competitor the program on the day we launch.
- **Keep the program private.** Rejected because a Player lending us a Card should be able to read what holds it, and a verified build needs public source.
- **BSL for everything.** Rejected because a licence on the SDK or the Settle Bot would discourage exactly the use we want from them.

## Consequences

- The licence does not stop a rewrite. The buyback route the program relies on is in Collector Crypt's public documentation, and a team could rebuild the program in a week or two. The licence only stops the code itself from being reused commercially.
- A licence can be loosened later and cannot be tightened for code already published, so this has to be in place before the first public push.
- Anyone who wants to operate the program as a lending service for real funds on mainnet before the change date needs our written permission. Every other use is granted by the licence.
