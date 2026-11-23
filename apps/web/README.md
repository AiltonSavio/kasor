Phone-first web app: the pack, the Reveal and the live Card (tickets 11 to 13).

## Environment

The settings the build and the server read are listed, with comments, in `.env.example`.

Mainnet deploy notes: build with `NEXT_PUBLIC_NETWORK=mainnet`. The Terms page names the operator, and a mainnet build has **no Terms page** (it answers 404) if the operator's name or contact email is empty. They come from `src/lib/operator.ts`, or from `NEXT_PUBLIC_OPERATOR_NAME` and `NEXT_PUBLIC_OPERATOR_EMAIL` when set; do not set either to an empty string. The devnet sandbox keeps its own short Terms page whatever is set.
