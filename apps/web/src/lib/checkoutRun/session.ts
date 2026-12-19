import { CheckoutRefused, type IssuedSwap } from "../checkout/api";
import { checkoutError } from "../checkout/offer";
import type { TokenSaleOffer } from "../checkout/sellFor";
import type { PublicSessionView } from "../checkout/session";
import { walletDeclined } from "../rpcRetry";
import { afterSale } from "./afterSale";
import { type CardReads, cardView } from "./card";
import { journeyScreen } from "./journey";
import { issueExpired, sessionRun, submitIssued } from "./lifecycle";
import type { CheckoutPorts } from "./ports";
import { canChoose, submitSale } from "./run";
import { checkoutShelf } from "./shelf";
import { PRICE_RENEWED, QUOTE_EXPIRED, RESUMED, SWAP_DECLINED, SWAP_NOT_LANDED, USDC_STAYS } from "./words";

export type Offer = TokenSaleOffer & { buyback: bigint };
export type CheckoutState = {
  session?: PublicSessionView;
  queued?: { code: string; phase: "waiting" | "retrying" | "retried" };
  stillOpening?: boolean;
  waitTimedOut?: boolean;
  busy?: "checking" | "keeping" | "keeping-usdc" | "recovering" | "selling" | "quoting" | "swapping";
  notice?: string | { pays: bigint; shown: bigint; decimals: number };
  /** Present only after a tap on this visit. A saved choice belongs to the receipt alone. */
  pressed?: Offer;
  twoApprovals: boolean;
  reviewedSale?: { approvalId?: string; transaction: Uint8Array; amount: bigint; buyback: bigint };
  expiredSwap?: boolean;
  quoted: boolean;
  approved?: number;
  quote?: IssuedSwap & { expires: number; id: number };
  seconds?: number;
};

export function openCheckout(ports: CheckoutPorts, visit: { notified?: string } = {}) {
  const { cache, server, wallet, clock, swapsLive } = ports;

  let onProceeds: (() => void) | undefined;
  const core = sessionRun<PublicSessionView, CheckoutState>(cache, {
    session: cache.current(),
    twoApprovals: false,
    quoted: false,
  });
  let sequence = 0;
  let stopTimer: (() => void) | undefined;
  const change = (patch: Partial<CheckoutState>) => {
    core.change(patch);
    if (!core.state().quote) {
      stopTimer?.();
      stopTimer = undefined;
    }
  };
  const fail = (error: unknown, swap = false) => {
    if (error instanceof CheckoutRefused && error.code === "WRONG_SECRET") {
      cache.forgetSecret();
      change({ quote: undefined, notice: RESUMED });
      return;
    }
    if (error instanceof CheckoutRefused && error.code === "APPROVAL_PENDING") void cache.refresh();
    const message = error instanceof CheckoutRefused ? checkoutError(error) : (error as Error).message;
    change({ notice: swap ? `${message} ${USDC_STAYS}` : message });
  };
  function tick() {
    const state = core.state();
    if (!state.quote) return;
    const seconds = Math.ceil((state.quote.expires - clock.now()) / 1000);
    if (seconds <= 0) change({ quote: undefined, expiredSwap: true, notice: QUOTE_EXPIRED });
    else if (seconds !== state.seconds) change({ seconds });
  }
  const journey = (facts?: { cardHeld?: boolean; buyback?: bigint; failed?: string }) =>
    journeyScreen({ session: core.state().session, holdsSecret: !!cache.secret(), swapsLive, ...facts });
  function observe() {
    const session = cache.current();
    if (session === core.state().session) return;
    if (session) cache.receipt(session);
    const was = journey().kind;
    change({
      session,
      ...(session?.salePending || (session?.approval && !core.state().reviewedSale && !core.state().quote)
        ? { notice: undefined }
        : {}),
    });
    if (was === "swapping" && journey().kind === "swap") change({ notice: SWAP_NOT_LANDED });
    void proceed();
  }
  async function proceed() {
    const { pressed, quote, quoted, approved, busy } = core.state();
    if (!core.active()) return;
    const screen = journey();
    // The sale already has its approval. Only the session secret authorizes Keep USDC.
    if (onProceeds && screen.kind === "swap" && screen.canDecide && !screen.usdcKept) {
      const keep = onProceeds;
      keep();
      if (onProceeds === keep) onProceeds = undefined;
      return;
    }
    if (!pressed || !wallet || wallet.address !== core.state().session?.wallet) return;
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
    const session = core.state().session;
    const secret = cache.secret();
    if (!core.active() || !session || !secret || core.state().busy || journey().kind !== "swap") return;
    change({ busy: "quoting", notice: undefined, quoted: true });
    try {
      const issued = await server.swapQuote(session.id, secret);
      const seconds = issued.quote.validForSecs;
      const expires = clock.now() + seconds * 1000;
      cache.put(issued.session);
      const id = ++sequence;
      change({
        quote: { ...issued, id, expires },
        seconds,
        ...(core.state().expiredSwap ? { expiredSwap: false, approved: id, notice: PRICE_RENEWED } : {}),
      });
      tick();
      if (core.state().quote && core.watching() && !stopTimer) stopTimer = clock.everySecond(tick);
    } catch (error) {
      fail(error);
    } finally {
      change({ busy: undefined });
    }
    await proceed();
  }
  async function swap() {
    const { session, quote, busy } = core.state();
    const secret = cache.secret();
    if (
      !core.active() ||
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
      const sent = await submitIssued(
        wallet,
        quote.transaction,
        { clock, expires: quote.expires },
        core.active,
        (signed) => server.sendSwap(session.id, secret, signed, quote.approvalId),
        () => server.cancelApproval(session.id, secret, quote.approvalId),
      );
      if (!sent) return;
      cache.put(sent);
      change({ quote: undefined });
    } catch (error) {
      change({ quote: undefined });
      if (walletDeclined(error)) {
        void cache.refresh();
        return change({ notice: SWAP_DECLINED });
      }
      if (issueExpired(error))
        change({
          expiredSwap: true,
          notice:
            error instanceof CheckoutRefused && error.code === "APPROVAL_EXPIRED"
              ? checkoutError(error)
              : QUOTE_EXPIRED,
        });
      else fail(error, true);
      void cache.refresh();
    } finally {
      change({ busy: undefined });
      cache.changed(wallet.address);
    }
  }
  function ownSession() {
    const { session, busy } = core.state();
    return core.active() && !busy && wallet?.current() && session?.wallet === wallet.address
      ? session
      : undefined;
  }
  // Keep is authoritative even if the origin cannot acknowledge cancellation.
  async function cancelBeforeKeep(id: string, secret: string, approvalId: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        server.cancelApproval(id, secret, approvalId),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 1500);
        }),
      ]);
    } catch {
      // An older origin may have no cancel route.
    } finally {
      clearTimeout(timer);
    }
  }
  async function keepChoice(choice: "card" | "usdc" | "proceeds") {
    const usdc = choice !== "card";
    const session = choice === "proceeds" ? core.state().session : ownSession();
    const secret = cache.secret();
    if (!session || !secret || (usdc ? journey().kind !== "swap" : !canChoose(session))) return false;
    const held = core.state().reviewedSale?.approvalId ?? core.state().quote?.approvalId;
    change({
      reviewedSale: undefined,
      busy: usdc ? "keeping-usdc" : "keeping",
      notice: undefined,
      quote: undefined,
    });
    try {
      if (held) await cancelBeforeKeep(session.id, secret, held);
      const kept = await (usdc ? server.keepUsdc : server.keep)(session.id, secret);
      await core.publish(kept);
      observe();
      if (usdc ? !kept.usdcKept : kept.state !== "kept") return false;
      onProceeds = undefined;
      change({ pressed: undefined, quote: undefined });
      if (!usdc) {
        if (kept.destination === null) cache.forgetSecret();
        cache.changed(kept.wallet);
      }
      return true;
    } catch (error) {
      // A sale or swap in another tab can move a session that was not polling yet.
      if (
        error instanceof CheckoutRefused &&
        ["SALE_PENDING", "SESSION_ENDED", "SWAP_UNVERIFIED", "SWAP_PENDING", "SWAPPED"].includes(
          error.code ?? "",
        )
      ) {
        await cache.refresh();
        observe();
        const latest = core.state().session;
        if (
          latest?.salePending ||
          latest?.swapPending ||
          latest?.swapUnverified ||
          latest?.swap ||
          latest?.state !== session.state
        )
          return false;
      }
      fail(error);
      return false;
    } finally {
      change({ busy: undefined });
    }
  }
  const keepUsdc = () => keepChoice("usdc");
  function whenProceedsArrive(keep: () => void) {
    if (!core.active()) return;
    onProceeds = keep;
    void proceed();
  }
  const shelf = checkoutShelf(ports, core.state, change, fail, journey, core.active);
  const run = {
    shelf,
    journey,
    state: core.state,
    keep: () => keepChoice("card"),
    keepUsdc,
    whenProceedsArrive,
    async recover() {
      const session = ownSession();
      if (!session || !wallet || cache.secret()) return;
      change({ busy: "recovering" });
      try {
        const result = await wallet.recover(session.id);
        cache.saveSecret(session.id, result.secret);
        change({ quote: undefined, notice: undefined });
      } catch (error) {
        fail(error);
      } finally {
        change({ busy: undefined });
      }
    },
    async sellUsdc(buyback: bigint) {
      const session = ownSession();
      const secret = cache.secret();
      if (!canChoose(session) || !secret) return;
      cache.chooseUsdc();
      const held = core.state().reviewedSale?.approvalId;
      change({ busy: "selling", reviewedSale: undefined, pressed: undefined, notice: undefined });
      try {
        if (held) await server.cancelApproval(session.id, secret, held);
        await submitSale(ports, session, secret, buyback);
      } catch (error) {
        fail(error);
      } finally {
        observe();
        change({ busy: undefined });
        whenProceedsArrive(() => void keepChoice("proceeds"));
        void cache.refresh();
        cache.changed(session.wallet);
      }
    },
    subscribe(listener: () => void) {
      return core.subscribe(
        listener,
        observe,
        () => {
          const session = core.state().session;
          if (session) cache.receipt(session);
          observe();
          tick();
          if (core.state().quote && !stopTimer) stopTimer = clock.everySecond(tick);
        },
        () => {
          stopTimer?.();
          stopTimer = undefined;
        },
      );
    },
    async sell(offer: Offer) {
      const { session, busy, twoApprovals, reviewedSale } = core.state();
      const secret = cache.secret();
      if (
        !core.active() ||
        !canChoose(session) ||
        busy ||
        !secret ||
        !wallet ||
        wallet.address !== session.wallet
      )
        return false;
      onProceeds = undefined;
      cache.chooseToken();
      change({ busy: "selling", pressed: offer, notice: undefined, quoted: false, approved: undefined });
      try {
        return await submitSale(ports, session, secret, offer.buyback, {
          offer,
          twoApprovals,
          reviewedSale,
          change,
          active: core.active,
        });
      } catch (error) {
        if (reviewedSale && issueExpired(error))
          change({ reviewedSale: { ...reviewedSale, approvalId: undefined } });
        fail(error);
        return false;
      } finally {
        observe();
        change({ busy: undefined });
        void cache.refresh();
        cache.changed(wallet.address);
        await proceed();
      }
    },
    quote: ask,
    swap,
  };
  return {
    ...run,
    card(facts: CardReads) {
      const state = core.state();
      const view = cardView(state, ports, facts);
      const { choices, held, offer, sold } = view;
      const { card } = facts;
      const buyback = view.words.bar.tokenSale?.buyback ?? facts.buyback;
      const { session } = state;
      return {
        ...view,
        sync(onSold: () => void) {
          if (!core.active() || !session || !sold || session !== core.state().session) return;
          cache.facts(session, card, sold);
          if (visit.notified === card) return;
          visit.notified = card;
          onSold();
        },
        recover: view.canRecover ? run.recover : undefined,
        keep: run.keep,
        keepFirst: async (): Promise<boolean> =>
          choices.kind === "choose" && (!!choices.kept || (view.words.bar.canDecide && (await run.keep()))),
        moves: {
          sell: () => held && buyback !== undefined && run.sellUsdc(buyback),
          sellForToken: () => held && offer && buyback !== undefined && run.sell({ ...offer, buyback }),
          quote: ask,
          swap,
          keepUsdc,
        },
      };
    },
  };
}
