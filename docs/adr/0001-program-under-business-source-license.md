---
status: accepted
---

# The program is source-available under BSL 1.1; the SDK and the Settle Bot are MIT

The program holds Players' Cards and lends the Pool's USDC, so anyone must be able to read it and check that the deployed program matches the source. It is also small, and nothing ties a Player to our app, so a larger venue that already sells packs could lift the code and offer the same Loan. We publish the program under the Business Source License 1.1 with a change date two years after first publication, when it becomes MIT. The SDK and the Settle Bot are MIT from the start: the SDK so that other apps can build on the program, the Settle Bot so that anyone can run one if ours stops, since anyone may Settle after a Deadline.

## Considered options

- **MIT for everything.** Simplest, and the usual choice for a hackathon entry. Rejected because it hands a competitor the audited program on the day we launch.
- **Keep the program private.** Rejected because a Player lending us a Card should be able to read what holds it, and a verified build needs public source.
- **BSL for everything.** Rejected because a licence on the SDK or the Settle Bot would discourage exactly the use we want from them.

## Consequences

- The licence does not stop a rewrite. The buyback route the program relies on is in Collector Crypt's public documentation, and a team could rebuild the program in a week or two. The licence only stops the code itself from being reused commercially.
- A licence can be loosened later and cannot be tightened for code already published, so this has to be in place before the first public push.
- Anyone who wants to run the program commercially before the change date needs our written permission.
