"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef } from "react";
import { type CardChoices, cardChoices } from "@/lib/checkout/cardChoices";
import { type SellFor, saleNote } from "@/lib/checkout/sellFor";
import { soldSale } from "@/lib/checkout/soldSale";
import { NETWORK } from "@/lib/config";
import { browserStore, recordSaleFacts } from "@/lib/history";
import { CARDS } from "@/lib/routes";
import { swapsOn } from "@/lib/tokenSwap";
import { Button } from "../Button";
import type { AmountToken } from "../TokenAmount";
import { useWallet } from "../WalletContext";
import { SwapQuote, type SwapTerms } from "./CheckoutRows";
import { useCardOrigin } from "./useCardOrigin";
import { NO_SECRET, useCheckoutChoices } from "./useCheckoutChoices";
import "./token-checkout.css";

/** The gold Sell for the token: the amount of the token the sale is worth, which the button names. */
export type TokenSaleButton = { token: AmountToken; amount: bigint; decimals: number };

/** What the Card's pinned bar offers for its checkout: Sell for the token in gold, Keep and Sell for USDC quiet. */
export type CheckoutBar = {
  /** The choices can be taken: the checkout is read, this device holds its secret and the Card is proved held. */
  canDecide: boolean;
  busy?: "keeping" | "selling";
  /** Which Sell this device pressed, also after a reload while its sale is checked. */
  intent?: SellFor;
  /** The gold action, when the Purchase came from a token that can be sold for (on devnet the sale pays USDC). */
  tokenSale?: TokenSaleButton;
  /** The Purchase was paid for a token: its USDC sale is never the gold action, even with no swap to offer. */
  forToken: boolean;
  /** No Sell for the token can be offered: its reads answered without one. Only then may a worth stand in its place. */
  noTokenSale: boolean;
  /** Keep is offered: the Card is not kept yet. */
  keepOffered: boolean;
  /** What a sale into the token means, under the choices; none on a USDC Purchase. */
  note?: string;
  notice?: ReactNode;
  /** Resume the checkout on this device by signing a message with its wallet. */
  recover?: () => void;
  onKeep: () => void;
  onSell: () => void;
  onSellForToken: () => void;
  /** Before a Borrow: the Card is kept, so the checkout no longer waits on it. False: the Borrow does not open. */
  keepFirst: () => Promise<boolean>;
};

/**
 * Where the Card was bought and its checkout's choices, however its screen was opened: the checkout in the address
 * (`?session=`, straight after a rip), else the one the Card's record names (a shelf, a typed address, a reload).
 */
export function useCardSale({
  card,
  inAddress,
  buyback,
  onSold,
}: {
  card: string;
  inAddress: string | undefined;
  buyback: bigint | undefined;
  onSold: () => void;
}) {
  const origin = useCardOrigin(card, inAddress, buyback);
  const checkout = useCardCheckout({
    card,
    // The origin names the address's checkout once it is read as this Card's, else the Card's record.
    session: origin.session ?? inAddress,
    finding: !origin.found,
    onSold,
  });
  return { origin, checkout };
}

/**
 * The Card's screen with the token checkout it was bought through, named in the address (`?session=`) or found from
 * the Card (`finding` while that is read): keep, sell, or sell and swap into the token, all through the checkout, so
 * its credit, receipt and attribution are the checkout's. Only the checkout's own wallet is offered its choices.
 */
export function useCardCheckout({
  card,
  session,
  finding,
  onSold,
}: {
  card: string;
  session: string | undefined;
  /** The Card's checkout is still being looked for: its choices may yet come, so nothing stands in for them. */
  finding: boolean;
  onSold: () => void;
}) {
  const router = useRouter();
  const { openConnect, wallet } = useWallet();
  const after = useCheckoutChoices({ id: session });
  const s = after.session;
  const sale = after.tokenSale;
  const othersCheckout = s !== undefined && wallet !== undefined && s.wallet !== wallet.address;
  const choices: CardChoices = finding
    ? { kind: "waiting" }
    : session && !othersCheckout
      ? cardChoices(after.journey, card)
      : { kind: "own" };
  const kept = choices.kind === "choose" && choices.kept === true;

  const journey = after.journey;

  const sold = choices.kind === "sold";
  const told = useRef(false);
  useEffect(() => {
    if (!sold || told.current) return;
    told.current = true;
    onSold();
  });

  const sell = (wants: SellFor) => {
    if (!wallet) return openConnect();
    if (wants === "token") after.moves.sellForToken();
    else after.moves.sell();
  };

  const canDecide = choices.kind === "choose" && choices.canDecide && !after.wrongWallet;
  // A sale underway no longer reads what the token sale offers: its absence then says nothing about the token.
  const selling = choices.kind === "selling" || choices.kind === "sold" || after.busy === "selling";
  // Sold, the bar stays (nothing pressable) until the screen has read the Card again and shows the sale.
  const bar: CheckoutBar | undefined =
    choices.kind !== "own"
      ? {
          canDecide: canDecide && !after.busy,
          busy: selling ? "selling" : after.busy === "keeping" ? "keeping" : undefined,
          tokenSale: sale && {
            token: { symbol: sale.symbol, image: sale.image },
            amount: sale.about.amount,
            decimals: sale.about.decimals,
          },
          forToken: s?.destination != null,
          noTokenSale: !finding && !sale && !selling && after.tokenSaleSettled,
          keepOffered: !finding && s?.state !== "kept",
          intent: after.chosen,
          note: selling && !sale ? undefined : saleNote(s?.destination, sale, swapsOn(NETWORK), after.noSwap),
          notice:
            after.wrongWalletNotice ??
            after.notice ??
            after.saleNotice ??
            (choices.kind === "waiting"
              ? "Reading your Pack's checkout…"
              : s && !after.secret && choices.kind === "choose"
                ? NO_SECRET
                : undefined),
          recover: after.recover,
          onKeep: () => {
            if (!wallet) return openConnect();
            void after.keep().then((kept) => {
              if (kept) router.push(CARDS);
            });
          },
          onSell: () => sell("usdc"),
          onSellForToken: () => sell("token"),
          keepFirst: async () => kept || (canDecide && after.keep()),
        }
      : undefined;

  // The sold screen's facts: what the sale paid, what she got, and the token page she rips on next.
  const soldFacts =
    choices.kind === "sold"
      ? soldSale({
          journey,
          chosen: after.chosen,
          token:
            after.token && s?.destination
              ? {
                  mint: s.destination,
                  symbol: after.token.symbol,
                  name: after.token.name,
                  ...(after.token.image ? { image: after.token.image } : {}),
                }
              : undefined,
        })
      : undefined;

  // Kept with the Card's Sold history, so it says what this screen says.
  useEffect(() => {
    if (soldFacts && s?.wallet) recordSaleFacts(browserStore(), s.wallet, card, soldFacts);
  }, [soldFacts, s?.wallet, card]);

  // The swap still to approve: drawn on the sold screen, under what the sale paid.
  const swap: SwapStep | undefined =
    soldFacts?.got.kind === "swap-offered"
      ? {
          symbol: after.token?.symbol ?? "the token",
          image: after.token?.image,
          decimals: after.token?.decimals,
          quote: after.quote,
          busy: after.busy,
          notice: after.wrongWalletNotice ?? after.notice,
          paused: after.wrongWallet !== undefined,
          on: after.moves,
        }
      : undefined;

  return {
    choices,
    bar,
    sold: soldFacts,
    swap,
  };
}

/** The swap of a sold Card's USDC into its token, still to approve, as the sold screen draws it. */
export type SwapStep = {
  symbol: string;
  image?: string;
  decimals: number | undefined;
  quote: SwapTerms | undefined;
  busy: string | undefined;
  notice: ReactNode;
  paused: boolean;
  on: { quote: () => void; swap: () => void; keepUsdc: () => void };
};

/** The swap on the sold screen, still to approve: its terms with Swap and Keep USDC. */
export function SwapPanel({ step }: { step: SwapStep }) {
  const { symbol, image, decimals, quote, busy, notice, paused, on } = step;
  return (
    <section className="sold-swap" aria-label={`Swap into ${symbol}`}>
      <h2 className="sold-swap-title">Swap into {symbol}</h2>
      {notice ? (
        <p className="tc-notice" role="alert">
          {notice}
        </p>
      ) : null}
      {quote && decimals !== undefined ? (
        <SwapQuote quote={quote} token={{ symbol, image }} decimals={decimals} untitled />
      ) : null}
      {quote ? (
        <Button
          variant="primary"
          onClick={on.swap}
          pending={busy === "swapping"}
          disabled={busy !== undefined || paused || decimals === undefined}
        >
          {busy === "swapping" ? "Approve in your wallet…" : `Swap into ${symbol}`}
        </Button>
      ) : (
        <Button
          variant="primary"
          onClick={on.quote}
          pending={busy === "quoting"}
          disabled={busy !== undefined || paused}
        >
          {busy === "quoting" ? "Pricing the swap…" : `Get a quote into ${symbol}`}
        </Button>
      )}
      <Button
        variant="quiet"
        onClick={on.keepUsdc}
        pending={busy === "keeping-usdc"}
        disabled={busy !== undefined || paused}
      >
        {busy === "keeping-usdc" ? "Keeping…" : "Keep USDC"}
      </Button>
    </section>
  );
}
