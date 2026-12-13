"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { type CardChoices, cardChoices } from "@/lib/checkout/cardChoices";
import type { JourneyScreen } from "@/lib/checkout/tokenJourney";
import { NETWORKS } from "@/lib/config";
import { publicPageRead } from "@/lib/data/community";
import { tokenPacksRead } from "@/lib/data/tokenPacks";
import { formatCents } from "@/lib/money";
import { CARDS } from "@/lib/routes";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { Check } from "../Pending";
import { useWallet } from "../WalletContext";
import { exactToken, Rows, SwapQuote, type SwapTerms, saleRows, usdc } from "./TokenCheckoutView";
import { NO_SECRET, SWAPS, useCheckoutChoices } from "./useCheckoutChoices";
import "./token-checkout.css";

export const BORROW_NOT_OFFERED =
  "This token's page does not offer borrowing. You can keep or sell the Card.";

/** Which Sell she pressed: the USDC kept, or the swap into the token quoted for her. */
export type SellFor = "usdc" | "token";

/** What the Card's pinned bar offers for its checkout: three choices of equal weight. */
export type CheckoutBar = {
  /** The choices can be taken: the checkout is read, this device holds its secret and the Card is proved held. */
  canDecide: boolean;
  busy?: "keeping" | "selling";
  /** Which Sell she pressed on this visit; unknown after a reload while its sale is checked. */
  intent?: SellFor;
  /** The token's symbol, when the sale can be swapped into it. */
  convertTo?: string;
  /** What a sale means, beside the Sell buttons. */
  note: string;
  notice?: string;
  /** Resume the checkout on this device by signing a message with its wallet. */
  recover?: () => void;
  onKeep: () => void;
  onSell: () => void;
  onConvert: () => void;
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
  const token = useQuery({
    ...tokenPacksRead(destination ?? ""),
    enabled: s?.destination != null,
    refetchInterval: false,
  }).data;
  const identity = token?.token?.mint === destination ? token?.token : undefined;
  const convertTo = s?.destination && SWAPS && token?.swapsLive === true ? identity?.symbol : undefined;
  const choices: CardChoices = session ? cardChoices(after.journey, card) : { kind: "own" };
  // Bought from a creator's page: Borrow (and Rip again in it) only as that page offers it.
  const fromPage = s !== undefined && s.source !== "direct";
  const page = useQuery({ ...publicPageRead(destination ?? ""), enabled: fromPage });
  const borrowOff = fromPage && page.data?.draft.actions?.borrow !== true;

  /** What she picked with Sell: the swap is quoted for her, or the USDC kept. */
  const [intent, setIntent] = useState<SellFor>();
  const [dismissed, setDismissed] = useState(false);
  const journey = after.journey;
  const swapOffered = journey.kind === "swap" && journey.canDecide && !journey.usdcKept;
  const { busy, quote, notice } = after;
  const asked = useRef(false);
  useEffect(() => {
    if (!swapOffered || busy || asked.current) return;
    if (intent === "usdc") {
      asked.current = true;
      after.moves.keepUsdc();
    } else if (intent === "token" && !quote && !notice) {
      asked.current = true;
      after.moves.quote();
    }
  });

  const sold = choices.kind === "sold";
  const told = useRef(false);
  useEffect(() => {
    if (!sold || told.current) return;
    told.current = true;
    onSold();
  });

  const sell = (wants: SellFor) => {
    if (!wallet) return openConnect();
    setIntent(wants);
    asked.current = false;
    void after.sell();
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
          convertTo,
          intent,
          note: `Selling is final. ${
            s?.destination == null
              ? "You keep the USDC."
              : convertTo
                ? "A swap needs separate approval. If it fails, you keep the USDC."
                : "Swaps are unavailable here. You keep the USDC."
          }`,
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
          onConvert: () => sell("token"),
          keepFirst: async () => canDecide && after.keep(),
        }
      : undefined;

  const sheetKind = choices.kind === "sold" ? choices.sheet : undefined;
  // Mounted for the whole visit, so closing it hands focus back to the screen.
  const sheet = session ? (
    <SwapSheet
      open={sheetKind !== undefined && !dismissed && !(sheetKind === "swap" && intent === "usdc")}
      journey={journey}
      symbol={identity?.symbol ?? "the token"}
      decimals={identity?.decimals}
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
  journey,
  symbol,
  decimals,
  quote,
  busy,
  notice,
  paused,
  on,
  onClose,
}: {
  open: boolean;
  journey: JourneyScreen;
  symbol: string;
  decimals: number | undefined;
  quote: SwapTerms | undefined;
  busy: string | undefined;
  notice: string | undefined;
  paused: boolean;
  on: { quote: () => void; swap: () => void; keepUsdc: () => void };
  onClose: () => void;
}) {
  const swap = journey.kind === "done" ? journey.swap : undefined;
  const title =
    journey.kind === "swap"
      ? `Swap into ${symbol}`
      : swap
        ? `Swapped into ${symbol}`
        : `Swapping into ${symbol}`;
  return (
    <Dialog open={open} title={title} onClose={busy === "swapping" ? () => {} : onClose}>
      <div className="tc tc-sheet">
        {journey.kind === "swap" ? (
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
