import { OwnedScreen } from "@/components/OwnedScreen";
import { SiteHeader } from "@/components/SiteHeader";
import { SoldCard } from "@/components/SoldCard";
import type { CheckoutBar } from "@/components/tokens/CardCheckout";
import { shortSwapNotice } from "@/components/tokens/ShortSwapNotice";
import { cardChoices } from "@/lib/checkout/cardChoices";
import type { DepositQuote, PublicSessionView } from "@/lib/checkout/session";
import { soldSale } from "@/lib/checkout/soldSale";
import { journeyScreen } from "@/lib/checkoutRun/journey";
import type { CheckoutState } from "@/lib/checkoutRun/session";
import { QUOTE_EXPIRED, SWAP_NOT_LANDED, saleWords } from "@/lib/checkoutRun/words";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { Reveal } from "@/lib/flow";
import { LENDING_OFF } from "@/lib/lendingOn";
import { InspectionFixture } from "../../InspectionFixture";
import { checkoutBonk as BONK_TOKEN, checkoutWorth } from "./fixtureReads";

/** The Card's screen opened from a token checkout (`/cards/<card>?session=`), one fixture per state. */
export const CARD_CHECKOUT_FIXTURES = [
  "card-checkout-choose",
  "card-checkout-choose-two-approvals",
  "card-checkout-choose-usdc",
  "card-checkout-choose-devnet",
  "card-checkout-choose-no-route",
  "card-checkout-selling",
  "card-checkout-sold-quote",
  "card-checkout-sold-no-quote",
  "card-checkout-sold-short",
  "card-checkout-sold-not-landed",
  "card-checkout-sold-devnet",
  "card-checkout-sold-usdc",
  "card-checkout-sold-usdc-left",
  "card-checkout-sold-swapping",
  "card-checkout-kept",
  "card-checkout-kept-token",
  "card-checkout-kept-token-devnet",
  "card-checkout-done",
];

const SIGNATURE = "5UfgJ5vVZxUxefDGqzqkVLHzHxVTyGH9StYVm7sYeVf6uZrgzVY9DZnqMKbqApmqF3DHTSpT4bQtwSeHNkZr3WWo";
const SWAP = "2pXmc1q9VAMw6y4Qd2KXwDkQ5xMGypa2cEfZ1LBDWqtiZkStq6jhDLxD8NoGpPsRfAeoWp3WFEyJrsJ4m5rXtNGY";
const noop = () => {};
const BONK = { symbol: BONK_TOKEN.symbol, decimals: checkoutWorth.decimals };
const BONK_MINT = BONK_TOKEN.mint;
/** The Buyback Price's worth in BONK, as the checkout's deposit-token read answers it. */
const WORTH: DepositQuote = {
  mint: BONK_MINT,
  ...BONK,
  amount: checkoutWorth.amount,
  value: "$31.00",
  verdict: "can-pay",
  reason: "Worth $31.00 at CoinGecko's price.",
  attribution: ATTRIBUTION,
};
const QUOTE = {
  inAmount: 31_000_000n,
  outAmount: 163_412_345_678n,
  minOut: 161_778_222_221n,
  impact: 0.004,
  feeLamports: 5000,
  validForSecs: 58,
};

/** The gold Sell for the token, priced as WORTH is. */
const SALE_FOR_BONK = {
  symbol: "BONK",
  about: { amount: BigInt(WORTH.amount), decimals: WORTH.decimals },
};

export function CardCheckoutFixture({ name, reveal }: { name: string; reveal: Reveal }) {
  const card = {
    address: reveal.card.address,
    name: reveal.card.name,
    imageUrl: reveal.card.imageUrl ?? null,
  };
  if (!CARD_CHECKOUT_FIXTURES.includes(name)) return null;
  const kept = name.startsWith("card-checkout-kept");
  const selling = name === "card-checkout-selling";
  const sold = name.startsWith("card-checkout-sold") || name === "card-checkout-done";
  const usdc = name === "card-checkout-choose-usdc" || name === "card-checkout-kept";
  const session: PublicSessionView = {
    kind: "public",
    id: "checkout",
    source: "direct",
    wallet: "player",
    packs: [reveal.packType],
    destination: usdc ? null : BONK_MINT,
    state: sold ? "sold" : kept ? "kept" : "revealed",
    pack: { code: reveal.packType, price: "25000000", signature: SIGNATURE },
    card,
    salePending: selling ? SIGNATURE : undefined,
    sale: sold ? { signature: SIGNATURE, amount: "31000000" } : undefined,
    swapPending: name === "card-checkout-sold-swapping" ? SWAP : undefined,
    swap:
      name === "card-checkout-done"
        ? { signature: SWAP, mint: BONK_MINT, amount: "163398765432", decimals: 5 }
        : undefined,
    rehearsedSwap:
      name === "card-checkout-sold-devnet"
        ? { mint: BONK_MINT, ...checkoutWorth, rehearsed: true }
        : undefined,
    usdcKept:
      name === "card-checkout-sold-usdc" || name === "card-checkout-sold-usdc-left" ? true : undefined,
  };
  const short = name === "card-checkout-sold-short";
  const quoted = short || name === "card-checkout-sold-quote";
  const shown = 180_000_000_000n;
  const state: CheckoutState = {
    seconds: quoted ? QUOTE.validForSecs : undefined,
    approved: short ? 1 : undefined,
    pressed: short
      ? { symbol: BONK.symbol, buyback: QUOTE.inAmount, about: { amount: shown, decimals: BONK.decimals } }
      : undefined,
    session,
    twoApprovals: name === "card-checkout-choose-two-approvals",
    quoted: quoted || name === "card-checkout-sold-no-quote" || name === "card-checkout-sold-not-landed",
    quote: quoted
      ? {
          approvalId: "fixture",
          session,
          id: 1,
          expires: Date.now() + QUOTE.validForSecs * 1000,
          transaction: new Uint8Array(),
          quote: { ...QUOTE, validUntil: 100n },
        }
      : undefined,
    notice: short
      ? { pays: QUOTE.outAmount, shown, decimals: BONK.decimals }
      : name === "card-checkout-sold-no-quote"
        ? QUOTE_EXPIRED
        : name === "card-checkout-sold-not-landed"
          ? SWAP_NOT_LANDED
          : undefined,
  };
  const journey = journeyScreen({
    session,
    holdsSecret: true,
    cardHeld: true,
    buyback: 31_000_000n,
    swapsLive: !name.endsWith("-devnet"),
  });
  const choices = cardChoices(journey, card.address);
  const chosen = name === "card-checkout-sold-usdc" ? "usdc" : selling || sold ? "token" : undefined;
  const words = saleWords({
    ...state,
    choices,
    settled: true,
    secret: true,
    finding: false,
    chosen,
    offer:
      usdc || sold || name === "card-checkout-choose-no-route"
        ? undefined
        : { ...SALE_FOR_BONK, image: BONK_TOKEN.image },
  });
  const BONK_ORIGIN = {
    token: BONK_TOKEN,
    worth: WORTH,
    destination: BONK_MINT,
  };
  const owned = (checkout?: CheckoutBar, origin: typeof BONK_ORIGIN | null = BONK_ORIGIN) => (
    <InspectionFixture reveal={reveal}>
      <OwnedScreen
        reveal={{ ...reveal, buyback: 31_000_000n }}
        receipt={{ signature: SIGNATURE, network: "devnet" }}
        canAct
        onSell={noop}
        lending={LENDING_OFF}
        origin={origin ?? undefined}
        checkout={checkout}
      />
    </InspectionFixture>
  );
  if (!sold)
    return owned(
      choices.kind === "own"
        ? undefined
        : { ...words.bar, onKeep: noop, onSell: noop, onSellForToken: noop, keepFirst: async () => true },
      name === "card-checkout-choose-usdc" ? null : BONK_ORIGIN,
    );
  return (
    <div className="page">
      <SiteHeader />
      <SoldCard
        card={card.address}
        name={card.name}
        imageUrl={reveal.card.imageUrl}
        token={BONK_TOKEN}
        sale={soldSale({ journey, chosen, token: BONK_TOKEN })}
        swap={{
          ...BONK,
          image: BONK_TOKEN.image,
          ...words.swap,
          notice:
            typeof words.notice === "object"
              ? shortSwapNotice({ ...words.notice, token: BONK_TOKEN })
              : words.notice,
          on: { quote: noop, swap: noop, keepUsdc: noop },
        }}
      />
    </div>
  );
}
