Phone-first web app: the pack, the Reveal and the live Card (tickets 11 to 13).

## Terms on mainnet

A mainnet build has no Terms page (it answers 404), and the borrow sheet shows no link to it, until `TERMS_APPROVED` is true in `src/lib/operator.ts` and the operator's name and email are set there. The draft line "Draft: not yet read by the operator." appears only while `TERMS_APPROVED` is false.

To preview the draft on a mainnet build, build with `NEXT_PUBLIC_NETWORK=mainnet NEXT_PUBLIC_TERMS_PREVIEW=1`. Never ship that build.

## Prediction markets

Borrow lists funded, standalone 12–48 hour markets from the wallet in
`NEXT_PUBLIC_PM_CREATOR`. Set it at build time. The creator signs the result after
the market closes. Publish the observation time, data source and tie rule before
opening a market. A winning outcome token claims one unit of market collateral.
Claims go to the wallet. Repayment and automatic sale keep their own Loan deadline.

Run the following in `apps/web`, with `PM_CREATOR_KEY_FILE` pointing at the
operator wallet. The optional `PM_RPC_URL` must belong to the named cluster.
Creation seeds the pool in the same transaction. Additional funding is optional.

```sh
node scripts/pm-market.cjs devnet create 24 25 'Will the first finalized slot after close be even?'
node scripts/pm-market.cjs devnet fund "$MARKET" 5
node scripts/pm-market.cjs devnet resolve "$MARKET" yes
```

On devnet, fund the creator with Kasor's devnet USDC. For an independent sponsor
test, set `PM_SPONSOR_MUSDC=yes` and fund it with sponsor mUSDC instead. The Borrow
list only offers markets payable with the Loan currency. On mainnet use native
Circle USDC, substitute `mainnet` in the commands and set
`PM_AUTHORIZE_MAINNET=yes` for each approved operation.

Budget 25 or 50 USDC for the initial pool and about 0.05 SOL for creation.
The Player needs SOL for swap fees and token account rent. A separate Player's
5 USDC purchase sends 0.05 USDC to the creator, 0.05 to the protocol, and 4.90
into the curve. The creator funds the pool at risk and can lose liquidity when
the market settles.
