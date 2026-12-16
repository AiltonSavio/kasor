import { CheckoutRefused, type IssuedSwap } from "../checkout/api";
import { checkoutError } from "../checkout/offer";
import { afterSale, type TokenSaleOffer } from "../checkout/sellFor";
import type { PublicSessionView } from "../checkout/session";
import { journeyScreen } from "../checkout/tokenJourney";
import { walletDeclined } from "../rpcRetry";
import type { CheckoutPorts } from "./ports";
import { canChoose, submitSale } from "./run";
import { QUOTE_EXPIRED, RESUMED, SWAP_DECLINED, SWAP_NOT_LANDED, USDC_STAYS } from "./words";

export type Offer = TokenSaleOffer & { buyback: bigint };
export type CheckoutState = {
  session?: PublicSessionView;
  busy?: "selling" | "quoting" | "swapping";
  notice?: string | { pays: bigint; shown: bigint; decimals: number };
  /** Present only after a tap on this visit. A saved choice belongs to the receipt alone. */
  pressed?: Offer;
  twoApprovals: boolean;
  warned?: boolean;
  quoted: boolean;
  approved?: number;
  quote?: IssuedSwap & { expires: number; id: number };
  seconds?: number;
};

export function openCheckout(ports: CheckoutPorts) {
  const { cache, server, wallet, clock, swapsLive } = ports;
  let left = false;
  let onProceeds: (() => void) | undefined;
  let state: CheckoutState = { session: cache.current(), twoApprovals: false, quoted: false };
  let sequence = 0;
  const listeners = new Set<() => void>();
  let unwatch: (() => void) | undefined;
  let stopTimer: (() => void) | undefined;
  const change = (patch: Partial<CheckoutState>) => {
    state = { ...state, ...patch };
    if (!state.quote) {
      stopTimer?.();
      stopTimer = undefined;
    }
    for (const listener of listeners) listener();
  };
  const fail = (error: unknown, swap = false) => {
    if (error instanceof CheckoutRefused && error.code === "WRONG_SECRET") {
      cache.forgetSecret();
      change({ quote: undefined, notice: RESUMED });
      return;
    }
    const message = error instanceof CheckoutRefused ? checkoutError(error) : (error as Error).message;
    change({ notice: swap ? `${message} ${USDC_STAYS}` : message });
  };
  function tick() {
    if (!state.quote) return;
    const seconds = Math.ceil((state.quote.expires - clock.now()) / 1000);
    if (seconds <= 0) change({ quote: undefined, notice: QUOTE_EXPIRED });
    else if (seconds !== state.seconds) change({ seconds });
  }
  const journey = () => journeyScreen({ session: state.session, holdsSecret: !!cache.secret(), swapsLive });
  function observe() {
    const session = cache.current();
    if (session === state.session) return;
    const was = journey().kind;
    change({ session, ...(session?.salePending ? { notice: undefined } : {}) });
    if (was === "swapping" && journey().kind === "swap") change({ notice: SWAP_NOT_LANDED });
    void proceed();
  }
  async function proceed() {
    const { pressed, quote, quoted, approved, busy } = state;
    if (left) return;
    const screen = journey();
    if (onProceeds && screen.kind === "swap" && screen.canDecide && !screen.usdcKept) {
      const keep = onProceeds;
      onProceeds = undefined;
      keep();
      return;
    }
    if (!pressed || !wallet || wallet.address !== state.session?.wallet) return;
    const step = afterSale({
      intent: "token",
      journey: screen,
      busy: !!busy,
      quoted,
      approved,
      shown: { ...pressed.about, usdc: pressed.buyback },
      quote: quote && { ...quote.quote, id: quote.id },
    });
    if (step === "quote") return ask();
    if (!quote) return;
    if (step === "approve") {
      change({ approved: quote.id });
      return swap();
    }
    if (step === "short" && approved !== quote.id) {
      change({
        approved: quote.id,
        notice: {
          pays: quote.quote.outAmount,
          shown: (pressed.about.amount * quote.quote.inAmount) / pressed.buyback,
          decimals: pressed.about.decimals,
        },
      });
    }
  }
  async function ask(): Promise<void> {
    const session = state.session;
    const secret = cache.secret();
    if (left || !session || !secret || state.busy || journey().kind !== "swap") return;
    change({ busy: "quoting", notice: undefined, quoted: true });
    try {
      const issued = await server.swapQuote(session.id, secret);
      const seconds = issued.quote.validForSecs;
      const expires = clock.now() + seconds * 1000;
      cache.put(issued.session);
      change({ quote: { ...issued, id: ++sequence, expires }, seconds });
      tick();
      if (state.quote && listeners.size && !stopTimer) stopTimer = clock.everySecond(tick);
    } catch (error) {
      fail(error);
    } finally {
      change({ busy: undefined });
    }
    await proceed();
  }
  async function swap() {
    const { session, quote, busy } = state;
    const secret = cache.secret();
    if (
      left ||
      !session ||
      !secret ||
      !wallet ||
      wallet.address !== session.wallet ||
      !quote ||
      busy ||
      journey().kind !== "swap"
    )
      return;
    if (quote.expires <= clock.now()) return tick();
    change({ busy: "swapping", notice: undefined });
    try {
      const signed = await wallet.sign(quote.transaction);
      if (left) return;
      cache.put(await server.sendSwap(session.id, secret, signed));
      change({ quote: undefined });
    } catch (error) {
      if (walletDeclined(error)) return change({ notice: SWAP_DECLINED });
      change({ quote: undefined });
      if (error instanceof CheckoutRefused && error.code === "SWAP_EXPIRED")
        change({ notice: QUOTE_EXPIRED });
      else fail(error, true);
      cache.refresh();
    } finally {
      change({ busy: undefined });
      cache.changed(wallet.address);
    }
  }
  return {
    state: () => state,
    subscribe(listener: () => void) {
      left = false;
      listeners.add(listener);
      if (!unwatch) {
        unwatch = cache.watch(observe);
        observe();
        tick();
        if (state.quote && !stopTimer) stopTimer = clock.everySecond(tick);
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          left = true;
          onProceeds = undefined;
          unwatch?.();
          unwatch = undefined;
          stopTimer?.();
          stopTimer = undefined;
        }
      };
    },
    async sell(offer: Offer) {
      const { session, busy, twoApprovals, warned } = state;
      const secret = cache.secret();
      if (left || !canChoose(session) || busy || !secret || !wallet || wallet.address !== session.wallet)
        return false;
      onProceeds = undefined;
      cache.chooseToken();
      change({ busy: "selling", pressed: offer, notice: undefined, quoted: false, approved: undefined });
      try {
        return await submitSale(ports, session, secret, offer.buyback, {
          offer,
          twoApprovals,
          warned: !!warned,
          change,
          active: () => !left,
        });
      } catch (error) {
        fail(error);
        return false;
      } finally {
        observe();
        change({ busy: undefined });
        cache.refresh();
        cache.changed(wallet.address);
        await proceed();
      }
    },
    quote: ask,
    swap,
    /** The USDC choice supplies its own Keep move. Only this visit may request it. */
    whenProceedsArrive(keep: () => void) {
      if (left) return;
      onProceeds = keep;
      void proceed();
    },
    discardQuote() {
      change({ notice: undefined, quote: undefined });
    },
    dismiss() {
      onProceeds = undefined;
      change({ notice: undefined, quote: undefined, pressed: undefined });
    },
  };
}
