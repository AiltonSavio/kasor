"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { type CardChoices, cardChoices } from "@/lib/checkout/cardChoices";
import {
  aboutWorth,
  type SellFor,
  SIMULATED_WORDS,
  saleAbout,
  saleNote,
  simulatedDelivery,
} from "@/lib/checkout/sellFor";
import type { DepositQuote } from "@/lib/checkout/session";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";
import { NETWORKS } from "@/lib/config";
import { publicPageRead } from "@/lib/data/community";
import { formatCents } from "@/lib/money";
import { CARDS } from "@/lib/routes";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { Check } from "../Pending";
import { useWallet } from "../WalletContext";
import { exactToken, Rows, SwapQuote, type SwapTerms, saleRows, usdc } from "./TokenCheckoutView";
import { NO_SECRET, useCheckoutChoices } from "./useCheckoutChoices";
import "./token-checkout.css";

export const BORROW_NOT_OFFERED =
  "This token's page does not offer borrowing. You can keep or sell the Card.";

/** The gold Sell for the token, as the bar words it. */
export type TokenSaleButton = {
  symbol: string;
  /** "About 1,634,000 BONK", or what stands for it when the token has no price. */
  about: string;
  /** Devnet: the sale pays USDC and the delivery is only shown. */
  simulated: boolean;
};

/** What the Card's pinned bar offers for its checkout: Sell for the token in gold, Keep and Sell for USDC quiet. */
export type CheckoutBar = {
  /** The choices can be taken: the checkout is read, this device holds its secret and the Card is proved held. */
  canDecide: boolean;
  busy?: "keeping" | "selling";
  /** Which Sell this device pressed, also after a reload while its sale is checked. */
  intent?: SellFor;
  /** The gold action, when the Purchase came from a token that can be sold for (or, on devnet, simulated). */
  tokenSale?: TokenSaleButton;
  /** What a sale means, under the choices. */
  note: string;
  notice?: string;
  /** Resume the checkout on this device by signing a message with its wallet. */
  recover?: () => void;
  onKeep: () => void;
  onSell: () => void;
  onSellForToken: () => void;
  /** Before a Borrow: the Card is kept, so the checkout no longer waits on it. False: the Borrow does not open. */
  keepFirst: () => Promise<boolean>;
};

/**
 * The Card's screen opened with the token checkout it was bought through (`?session=`): keep, sell, or sell and
 * swap into the token, all through the checkout, so its credit, receipt and attribution are the checkout's.
 */
export function useCardCheckout(card: string, session: string | undefined, onSold: () => void) {
  const router = useRouter();
  const { openConnect, wallet } = useWallet();
  const after = useCheckoutChoices({ id: session });
  const s = after.session;
  const destination = s ? (s.destination ?? NETWORKS.mainnet.usdcMint) : undefined;
  const identity = after.token;
  const sale = after.tokenSale;
  const choices: CardChoices = session ? cardChoices(after.journey, card, after.chosen) : { kind: "own" };
  // Bought from a creator's page: Borrow (and Rip again in it) only as that page offers it.
  const fromPage = s !== undefined && s.source !== "direct";
  const page = useQuery({ ...publicPageRead(destination ?? ""), enabled: fromPage });
  const borrowOff = fromPage && page.data?.draft.actions?.borrow !== true;

  const [dismissed, setDismissed] = useState(false);
  const journey = after.journey;
  const { busy, pressed: intent } = after;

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
  // Sold, the bar stays (nothing pressable) until the screen has read the Card again and shows the sale.
  const bar: CheckoutBar | undefined =
    choices.kind !== "own"
      ? {
          canDecide: canDecide && !after.busy,
          busy:
            choices.kind === "selling" || choices.kind === "sold" || after.busy === "selling"
              ? "selling"
              : after.busy === "keeping"
                ? "keeping"
                : undefined,
          tokenSale: sale && { symbol: sale.symbol, about: saleAbout(sale), simulated: sale.simulated },
          intent: after.chosen,
          note: saleNote(s?.destination, sale),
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
          keepFirst: async () => canDecide && after.keep(),
        }
      : undefined;

  const sheetKind = choices.kind === "sold" ? choices.sheet : undefined;
  // Mounted for the whole visit, so closing it hands focus back to the screen.
  const sheet = session ? (
    <SwapSheet
      open={sheetKind !== undefined && !dismissed && !(sheetKind === "swap" && intent === "usdc")}
      simulated={sheetKind === "devnet-sale"}
      journey={journey}
      symbol={identity?.symbol ?? "the token"}
      decimals={identity?.decimals}
      worth={after.worth}
      quote={after.quote}
      busy={after.busy}
      notice={after.wrongWalletNotice ?? after.notice}
      paused={after.wrongWallet !== undefined}
      on={after.moves}
      onClose={() => {
        // Closing the swap's offer declines it: the USDC is kept, and the checkout stops waiting on her.
        if (journey.kind === "swap" && !busy) after.moves.keepUsdc();
        setDismissed(true);
      }}
    />
  ) : null;

  return {
    choices,
    bar,
    sheet,
    /** Why the Card's Borrow is not offered here, when the page it was bought from does not offer it. */
    borrowRefusal: borrowOff ? BORROW_NOT_OFFERED : undefined,
  };
}

/** The swap of the sale's USDC into the token, over the Card's screen: its terms, its progress, then its receipt. */
export function SwapSheet({
  open,
  simulated,
  journey,
  symbol,
  decimals,
  worth,
  quote,
  busy,
  notice,
  paused,
  on,
  onClose,
}: {
  open: boolean;
  /** Devnet's stand-in after Sell for the token: what mainnet would have delivered, never that it arrived. */
  simulated?: boolean;
  journey: JourneyScreen;
  symbol: string;
  decimals: number | undefined;
  /** The sale's worth in the token at CoinGecko's price. */
  worth?: DepositQuote;
  quote: SwapTerms | undefined;
  busy: string | undefined;
  notice: string | undefined;
  paused: boolean;
  on: { quote: () => void; swap: () => void; keepUsdc: () => void };
  onClose: () => void;
}) {
  const swap = journey.kind === "done" ? journey.swap : undefined;
  const title = simulated
    ? SIMULATED_WORDS.title(symbol)
    : journey.kind === "swap"
      ? `Swap into ${symbol}`
      : swap
        ? `Swapped into ${symbol}`
        : `Swapping into ${symbol}`;
  const about = aboutWorth(worth, symbol);
  return (
    <Dialog open={open} title={title} onClose={busy === "swapping" ? () => {} : onClose}>
      <div className="tc tc-sheet">
        {simulated && journey.kind === "done" ? (
          <>
            <p className="tc-amount">{about ?? `${symbol} at CoinGecko's price`}</p>
            <p className="tc-sub">{SIMULATED_WORDS.priced}</p>
            <p className="tc-note">{simulatedDelivery(symbol, usdc(journey.sale))}</p>
            <Rows
              rows={[
                ...saleRows(journey),
                { label: SIMULATED_WORDS.row(symbol), value: about ?? "No price" },
              ]}
            />
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </>
        ) : journey.kind === "swap" ? (
          <>
            <p className="tc-sub">
              Sold for {formatCents(journey.sale)} <Check /> {usdc(journey.sale)} is in your wallet.
            </p>
            {notice ? (
              <p className="tc-notice" role="alert">
                {notice}
              </p>
            ) : null}
            {quote && decimals !== undefined ? (
              <SwapQuote quote={quote} symbol={symbol} decimals={decimals} untitled />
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
              variant="secondary"
              onClick={on.keepUsdc}
              pending={busy === "keeping-usdc"}
              disabled={busy !== undefined || paused}
            >
              {busy === "keeping-usdc" ? "Keeping…" : "Keep USDC"}
            </Button>
          </>
        ) : journey.kind === "swapping" ? (
          <>
            <p className="tc-note" aria-live="polite">
              Your {usdc(journey.sale)} is on its way into {symbol}. You can close this: the swap finishes
              without you.
            </p>
            <Rows rows={saleRows(journey)} />
            <Button onClick={onClose}>Close</Button>
          </>
        ) : journey.kind === "done" && swap ? (
          <>
            <p className="tc-amount">{exactToken(swap.amount, swap.decimals, symbol)}</p>
            <p className="tc-sub">in your wallet</p>
            <Rows
              rows={[
                ...saleRows(journey),
                {
                  label: "Swapped",
                  value: exactToken(swap.amount, swap.decimals, symbol),
                  link: swap.signature,
                },
              ]}
            />
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
