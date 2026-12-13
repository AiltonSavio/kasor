import type { ReactNode } from "react";
import { OwnedScreen } from "@/components/OwnedScreen";
import { SiteHeader } from "@/components/SiteHeader";
import { SoldView } from "@/components/SoldView";
import { type CheckoutBar, SwapSheet } from "@/components/tokens/CardCheckout";
import type { DepositQuote } from "@/lib/checkout/session";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { Reveal } from "@/lib/flow";
import { LENDING_OFF } from "@/lib/lendingOn";

/** The Card's screen opened from a token checkout (`/cards/<card>?session=`), one fixture per state. */
export const CARD_CHECKOUT_FIXTURES = [
  "card-checkout-choose",
  "card-checkout-choose-usdc",
  "card-checkout-selling",
  "card-checkout-sold-quote",
  "card-checkout-sold-no-quote",
  "card-checkout-kept",
  "card-checkout-done",
];

const SIGNATURE = "5UfgJ5vVZxUxefDGqzqkVLHzHxVTyGH9StYVm7sYeVf6uZrgzVY9DZnqMKbqApmqF3DHTSpT4bQtwSeHNkZr3WWo";
const SWAP = "2pXmc1q9VAMw6y4Qd2KXwDkQ5xMGypa2cEfZ1LBDWqtiZkStq6jhDLxD8NoGpPsRfAeoWp3WFEyJrsJ4m5rXtNGY";
const noop = () => {};
const BONK = { symbol: "BONK", decimals: 5 };
const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
/** The Buyback Price's worth in BONK, as the checkout's deposit-token read answers it. */
const WORTH: DepositQuote = {
  mint: BONK_MINT,
  ...BONK,
  amount: "163412345678",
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

const bar = (extra: Partial<CheckoutBar> = {}): CheckoutBar => ({
  canDecide: true,
  convertTo: "BONK",
  forToken: true,
  note: "A swap needs separate approval. If it fails, you keep the USDC.",
  onKeep: noop,
  onSell: noop,
  onConvert: noop,
  keepFirst: async () => true,
  ...extra,
});

export function CardCheckoutFixture({
  name,
  reveal,
  Wrap,
}: {
  name: string;
  reveal: Reveal;
  /** The Card's facts and loan terms, as the Card's screen has them read. */
  Wrap: (p: { children: ReactNode }) => ReactNode;
}) {
  const card = {
    address: reveal.card.address,
    name: reveal.card.name,
    imageUrl: reveal.card.imageUrl ?? null,
  };
  const receipt = {
    card,
    sale: 31_000_000n,
    saleSignature: SIGNATURE,
    paid: { amount: 25_000_000n, signature: SIGNATURE },
  };
  const BONK_ORIGIN = { token: { mint: BONK_MINT, symbol: BONK.symbol }, worth: WORTH };
  const owned = (checkout?: CheckoutBar, origin: typeof BONK_ORIGIN | null = BONK_ORIGIN) => (
    <Wrap>
      <OwnedScreen
        reveal={{ ...reveal, buyback: 31_000_000n }}
        receipt={{ signature: SIGNATURE, network: "devnet" }}
        canAct
        onSell={noop}
        lending={LENDING_OFF}
        origin={origin ?? undefined}
        checkout={checkout}
      />
    </Wrap>
  );
  const sold = (journey: JourneyScreen, quote?: typeof QUOTE) => (
    <div className="page">
      <SiteHeader />
      <SoldView
        card={card.address}
        name={card.name}
        imageUrl={reveal.card.imageUrl}
        received={31_000_000n}
        receipt={{ signature: SIGNATURE, network: "devnet" }}
      />
      <SwapSheet
        open
        journey={journey}
        {...BONK}
        quote={quote}
        busy={undefined}
        notice={quote ? undefined : "Quote expired. Get a fresh quote before approving."}
        paused={false}
        on={{ quote: noop, swap: noop, keepUsdc: noop }}
        onClose={noop}
      />
    </div>
  );
  switch (name) {
    case "card-checkout-choose":
      return owned(bar());
    case "card-checkout-choose-usdc":
      return owned(bar({ convertTo: undefined, forToken: false, note: undefined }), null);
    case "card-checkout-selling":
      return owned(bar({ canDecide: false, busy: "selling", intent: "token" }));
    case "card-checkout-sold-quote":
      return sold({ kind: "swap", ...receipt, canDecide: true, usdcKept: false }, QUOTE);
    case "card-checkout-sold-no-quote":
      return sold({ kind: "swap", ...receipt, canDecide: true, usdcKept: false });
    case "card-checkout-kept":
      return owned();
    case "card-checkout-done":
      return sold({
        kind: "done",
        ending: "swapped",
        ...receipt,
        swap: { signature: SWAP, amount: 163_398_765_432n, decimals: 5 },
      });
    default:
      return null;
  }
}
