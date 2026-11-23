Phone-first web app: the pack, the Reveal and the live Card (tickets 11 to 13).

## Terms on mainnet

A mainnet build has no Terms page (it answers 404), and the borrow sheet shows no link to it, until `TERMS_APPROVED` is true in `src/lib/operator.ts` and the operator's name and email are set there. The draft line "Draft: not yet read by the operator." appears only while `TERMS_APPROVED` is false.

To preview the draft on a mainnet build, build with `NEXT_PUBLIC_NETWORK=mainnet NEXT_PUBLIC_TERMS_PREVIEW=1`. Never ship that build.
