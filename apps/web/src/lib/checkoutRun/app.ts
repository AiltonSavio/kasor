import { shortAddress } from "../accountMenu";
import { type AppIssue, CheckoutRefused, type checkoutApi } from "../checkout/api";
import { checkoutError, type OfferedPack } from "../checkout/offer";
import type { SellFor } from "../checkout/sellFor";
import type { WindowSession } from "../checkout/session";
import { SalePriceChanged } from "../errorWords";
import { PackStillOpening } from "../flow";
import { walletDeclined } from "../rpcRetry";
import { afterSale, shortSwap } from "./afterSale";
import { type AppFacts, appJourney } from "./appScreen";
import { issueExpired, type RunCache, saleIssue, sessionRun, submitIssued } from "./lifecycle";
import type { CheckoutPorts } from "./ports";
import type { PayGuard } from "./ripAttempt";
import { PRICE_RENEWED, SALE_DECLINED, SWAP_DECLINED, SWAP_NOT_LANDED } from "./words";

export type AppPorts = {
  server: Pick<
    typeof checkoutApi,
    "cancelApproval" | "sellQuote" | "sendSale" | "sold" | "swapQuote" | "sendSwap" | "continueInto" | "keep"
  >;
  cache: RunCache<WindowSession>;
  clock: Pick<CheckoutPorts["clock"], "now">;
  swapsLive: boolean;
  wallet?: Omit<NonNullable<CheckoutPorts["wallet"]>, "recover">;
  announce: (s: WindowSession) => void;
  returned?: (s: WindowSession) => boolean;
  leave?: (s?: WindowSession) => void;
  tell: (s?: WindowSession, failed?: string) => void;
  select: (id: string) => void;
  rip: (session: WindowSession, pack: OfferedPack["pack"], guard: PayGuard) => Promise<void>;
  report: (
    session: WindowSession,
    buyback: bigint,
  ) => Promise<{
    refund: bigint;
    transaction: Uint8Array;
    signature: (signed: Uint8Array) => string;
    submit: (signed: Uint8Array) => Promise<string>;
  }>;
};
export type AppNotice = string | { solNeedLamports: number };
export type AppState = {
  session?: WindowSession;
  returned?: boolean;
  plainRefund?: bigint;
  intent?: SellFor;
  revisedPrice?: bigint;
  quoted?: boolean;
  expired?: boolean;
  twoApprovals?: boolean;
  checkAgain?: "confirm" | "register";
  busy?: "checking" | "keeping" | "selling" | "quoting" | "swapping" | "paying" | "continuing";
  notice?: AppNotice;
  skipped?: boolean;
  reviewing?: boolean;
  stillOpening?: boolean;
  quote?: AppIssue & {
    short?: ReturnType<typeof shortSwap>;
    action: "sell" | "swap";
    expires: number;
    symbol: string;
    decimals: number;
  };
};
function samePurchase(a: WindowSession, b: WindowSession) {
  return (
    a.id === b.id &&
    a.wallet === b.wallet &&
    a.card?.address === b.card?.address &&
    a.pack?.signature === b.pack?.signature &&
    a.app.depositToken === b.app.depositToken &&
    a.sale?.signature === b.sale?.signature
  );
}

function refusal(error: unknown) {
  if (error instanceof CheckoutRefused) {
    if (error.code === "NOT_ENOUGH_SOL" && error.solNeedLamports !== undefined)
      return { solNeedLamports: error.solNeedLamports };
    if (
      ["SESSION_ISSUE_LIMIT", "WALLET_ISSUE_LIMIT", "APP_ISSUE_LIMIT", "QUOTES_BUSY"].includes(
        error.code ?? "",
      )
    )
      return "Too many quotes right now. Wait a minute and try again.";
  }
  return checkoutError(error);
}
export function openAppCheckout(ports: AppPorts) {
  const { server, cache, clock, wallet, swapsLive } = ports;
  const core = sessionRun<WindowSession, AppState>(cache, { session: cache.current() });
  const { state, change, active } = core;
  let announced = false,
    ended = false,
    selected = false;
  let held:
    | { session: WindowSession; signature: string; current: () => boolean; send: () => Promise<void> }
    | undefined;
  let prepared: Awaited<ReturnType<AppPorts["report"]>> | undefined;
  let estimate: { amount: bigint; decimals: number; usdc: bigint } | undefined;
  let token: { symbol: string; decimals: number } | undefined;
  const done = (failed?: string) => {
    if (!active()) return;
    if (ended) return ports.leave?.(state().session);
    ended = true;
    ports.tell(state().session, failed);
  };
  function observe() {
    const session = cache.current();
    const old = state().session;
    if (session !== old) {
      const settled =
        session?.state !== old?.state ||
        (old && session && !samePurchase(old, session)) ||
        session?.salePending ||
        session?.swapPending ||
        session?.swapUnverified;
      if (settled) {
        prepared = undefined;
        if (
          !session ||
          !held ||
          !samePurchase(session, held.session) ||
          session.salePending !== held.signature
        )
          held = undefined;
      }
      change({
        session,
        ...(settled
          ? {
              plainRefund: undefined,
              revisedPrice: undefined,
              expired: false,
              checkAgain: undefined,
              quote: undefined,
              notice: undefined,
            }
          : {}),
        ...(session?.approval && !state().quote && !state().busy ? { notice: undefined } : {}),
        ...(old?.swapPending && !session?.swapPending && !session?.swap && !session?.swapUnverified
          ? { notice: SWAP_NOT_LANDED }
          : {}),
      });
    }
    if (!session || !active() || ended) return;
    if ((session.state === "sold" || session.state === "kept") && ports.returned?.(session)) {
      ended = true;
      change({ returned: true });
      return;
    }
    if (held && session.salePending === held.signature) {
      void submitHeld();
      return;
    }
    if (!announced) {
      announced = true;
      ports.announce(session);
    }
    if (session.state === "abandoned" && session.continuedIn && !selected) {
      selected = true;
      ports.select(session.continuedIn);
      return;
    }
    if (session.swapPending || session.swapUnverified) return;
    const journey = appJourney(session, swapsLive);
    if (journey.kind === "done") {
      done();
      return;
    }
    const { intent, busy, quoted, quote } = state();
    if (
      wallet?.address === session.wallet &&
      token &&
      afterSale({
        intent,
        journey,
        busy: !!busy,
        quoted: !!quoted,
        approved: undefined,
        shown: estimate,
        quote: quote && { ...quote.quote, outAmount: quote.quote.minOut, id: 0 },
      }) === "quote"
    )
      void trade("swap", {});
  }
  function valid(s: WindowSession, action: "sell" | "swap") {
    const step = appJourney(s, swapsLive);
    return (
      !s.swapPending &&
      !s.swapUnverified &&
      (action === "sell" ? step.kind === "reveal" : step.kind === "swap")
    );
  }
  async function trade(action: "sell" | "swap", facts: AppFacts) {
    const { session: s, quote, busy } = state();
    if (!s || state().checkAgain || busy || !active() || ended || !valid(s, action)) return;
    if (!wallet?.current() || wallet.address !== s.wallet) {
      change({
        notice: s.wallet
          ? `Connect the wallet ${shortAddress(s.wallet)} to continue.`
          : "Connect the wallet that paid for this Pack.",
      });
      return;
    }
    const current = () => {
      const latest = cache.current();
      return (
        active() && !ended && wallet.current() && !!latest && samePurchase(latest, s) && valid(latest, action)
      );
    };
    const deposit = facts.deposit;
    const sale = action === "sell";
    const shown = state().revisedPrice ?? facts.buyback;
    if (sale && shown === undefined) return;
    const unavailable = deposit && deposit !== "reading" && deposit.verdict === "cant-pay";
    const intent = sale
      ? (state().intent ?? (s.app.depositToken && swapsLive && !unavailable ? "token" : "usdc"))
      : "token";
    if (
      deposit &&
      deposit !== "reading" &&
      deposit.mint === s.app.depositToken &&
      deposit.verdict !== "cant-pay"
    ) {
      token = deposit;
      const usdc = sale ? shown : s.sale && BigInt(s.sale.amount);
      if (usdc && !quote) estimate = { amount: BigInt(deposit.amount), decimals: deposit.decimals, usdc };
    }
    if (intent === "token" && (!token || unavailable)) {
      change({
        notice: deposit && deposit !== "reading" ? deposit.reason : "Wait for the token price and try again.",
      });
      return;
    }
    change({
      busy: sale ? "selling" : quote ? "swapping" : "quoting",
      notice: undefined,
      intent,
      quoted: !sale,
    });
    let renewed = state().expired;
    let sending = false;
    let unused: string | undefined;
    try {
      if (sale && prepared && shown !== undefined) {
        const plain = prepared;
        prepared = undefined;
        change({ plainRefund: undefined });
        if (plain.refund < shown) throw new SalePriceChanged(plain.refund);
        await plainSale(s, plain, wallet, current);
        return;
      }
      if (quote && quote.action === action && samePurchase(quote.session, s) && clock.now() < quote.expires) {
        if (sale && shown !== undefined && quote.quote.inAmount < shown) {
          unused = quote.approvalId;
          throw new SalePriceChanged(quote.quote.inAmount);
        }
        const sent = await submitIssued(
          wallet,
          quote.transaction,
          { clock, expires: quote.expires },
          current,
          (signed) => {
            sending = true;
            return sale
              ? server.sendSale(s.id, signed, quote.approvalId)
              : server.sendSwap(s.id, signed, quote.approvalId);
          },
          () => server.cancelApproval(s.id, quote.approvalId),
        );
        if (sent) await core.publish(sent);
        change({ quote: undefined });
        return;
      }
      change({ quote: undefined });
      if (quote) renewed = true;
      let choice = state().twoApprovals ? "usdc" : intent;
      const ask = async () => {
        const issue = await saleIssue(() => server.sellQuote(s.id, choice));
        if (!issue || issue.sellFor === choice || !current()) return issue;
        await server.cancelApproval(s.id, issue.approvalId);
        const retry = await server.sellQuote(s.id, choice);
        unused = retry.approvalId;
        if (retry.sellFor !== choice) throw Error("The sale changed. Check the amount and try again.");
        return retry;
      };
      let issued = sale ? await ask() : await server.swapQuote(s.id);
      unused = issued?.approvalId;
      if (!current()) return;
      if (!issued && choice === "token") {
        choice = "usdc";
        change({ twoApprovals: true });
        issued = await ask();
        unused = issued?.approvalId;
      }
      if (!current()) return;
      if (!issued) {
        if (shown === undefined) return;
        const plain = await ports.report(s, shown);
        if (!current()) return;
        if (intent === "token") {
          prepared = plain;
          change({ plainRefund: plain.refund });
        } else await plainSale(s, plain, wallet, current);
        return;
      }
      const fresh = issued.session;
      if (!samePurchase(fresh, s) || !valid(fresh, action) || (sale && issued.sellFor !== choice))
        throw Error("The checkout changed. Reload and try again.");
      if (sale && shown !== undefined && issued.quote.inAmount < shown)
        throw new SalePriceChanged(issued.quote.inAmount);
      const units = sale && choice === "usdc" ? { symbol: "USDC", decimals: 6 } : token;
      if (!units) return;
      change({
        ...(renewed && sale ? { revisedPrice: issued.quote.inAmount } : {}),
        expired: false,
        notice: renewed ? PRICE_RENEWED : undefined,
        quote: {
          ...issued,
          short:
            estimate && (!sale || choice === "token")
              ? shortSwap(estimate, issued.quote.inAmount, issued.quote.minOut)
              : undefined,
          action,
          symbol: units.symbol,
          decimals: units.decimals,
          expires: clock.now() + issued.quote.validForSecs * 1000,
        },
      });
      unused = undefined;
    } catch (error) {
      if (error instanceof SalePriceChanged && current()) change({ revisedPrice: error.offered });
      change({
        quote: undefined,
        expired: (sending && issueExpired(error)) || renewed,
        notice: walletDeclined(error) ? (sale ? SALE_DECLINED : SWAP_DECLINED) : refusal(error),
      });
      if (sending) await reconcile();
      else if ((error instanceof CheckoutRefused && error.code === "APPROVAL_PENDING") || quote)
        await Promise.resolve(cache.refresh()).catch(() => undefined);
    } finally {
      if (unused) await server.cancelApproval(s.id, unused).catch(() => undefined);
      change({ busy: undefined });
      if (sending) cache.changed(wallet.address);
      observe();
    }
  }
  async function plainSale(
    s: WindowSession,
    plain: Awaited<ReturnType<AppPorts["report"]>>,
    signer: NonNullable<AppPorts["wallet"]>,
    current: () => boolean,
  ) {
    if (!current()) return;
    const signed = await signer.sign(plain.transaction);
    if (!current()) return;
    const signature = plain.signature(signed);
    held = {
      signature,
      session: s,
      current,
      send: async () => {
        if (!signer.current()) return;
        try {
          await plain.submit(signed);
        } finally {
          cache.changed(signer.address);
          await reconcile();
        }
      },
    };
    await registerPlain();
  }
  async function registerPlain() {
    const attempt = held;
    if (!attempt?.current()) return;
    const { session: s, signature } = attempt;
    try {
      const { session } = await server.sold(s.id, signature);
      if (held !== attempt || !attempt.current()) return;
      if (!samePurchase(session, s) || session.salePending !== signature) {
        held = undefined;
        change({
          checkAgain: undefined,
          notice: "The sale was not submitted. Check your checkout before trying again.",
        });
        return;
      }
      await core.publish(session);
      await submitHeld();
    } catch (error) {
      if (held !== attempt) return;
      if (error instanceof CheckoutRefused && error.status < 500) {
        held = undefined;
        change({ checkAgain: undefined, notice: refusal(error) });
      } else
        change({
          checkAgain: "register",
          notice: "We could not register your sale. Try again to send it with the same signature.",
        });
    }
  }
  // A cache refresh and the registration reply can each be first to confirm the signature.
  async function submitHeld() {
    const latest = cache.current();
    if (
      !held ||
      !active() ||
      ended ||
      !latest ||
      !samePurchase(latest, held.session) ||
      latest.salePending !== held.signature
    )
      return;
    const { send } = held;
    held = undefined;
    try {
      await send();
    } catch (error) {
      change({ notice: refusal(error) });
    }
  }
  async function reconcile() {
    try {
      await cache.refresh();
      change({ checkAgain: undefined });
    } catch {
      change({ checkAgain: "confirm" });
    }
  }
  async function move(busy: "paying" | "keeping" | "continuing", work: (s: WindowSession) => Promise<void>) {
    const { session: s } = state();
    if (
      !active() ||
      ended ||
      !s ||
      state().busy ||
      state().checkAgain ||
      s.confirming ||
      s.swapUnverified ||
      s.salePending ||
      s.state !== (busy === "keeping" ? "revealed" : "opened")
    )
      return false;
    prepared = undefined;
    change({ busy, notice: undefined, quote: undefined, plainRefund: undefined });
    try {
      await work(s);
      return true;
    } catch (error) {
      if (error instanceof PackStillOpening) change({ stillOpening: true });
      else change({ notice: refusal(error) });
      return false;
    } finally {
      change({ busy: undefined });
      observe();
    }
  }
  return {
    state,
    done,
    refreshApproval: () => cache.refresh(),
    restored: () => {
      if (ended) change({ returned: true });
    },
    subscribe: (listener: () => void) => core.subscribe(listener, observe, observe, () => {}),
    async checkAgain() {
      if (!active() || ended || state().busy || !state().checkAgain) return;
      change({ busy: "checking" });
      if (held) await registerPlain();
      else await reconcile();
      change({ busy: undefined });
      observe();
    },
    sell: (facts: AppFacts) => trade("sell", facts),
    swap: (facts: AppFacts) => trade("swap", facts),
    keep: () =>
      move("keeping", async (s) => {
        await core.publish(await server.keep(s.id));
      }),
    skip: () => change({ skipped: true }),
    continueInto: (id: string) =>
      move("continuing", async (s) => {
        const next = await server.continueInto(s.id, id);
        cache.put(next);
        if (active() && !selected) {
          selected = true;
          ports.select(id);
        }
      }),
    skipReview: () => change({ reviewing: false }),
    /** A payment that ended before anything was asked of the wallet: `words` say why. */
    refuse: (words: string) => change({ notice: words }),
    /** The window is busy while `work` reads how a press of Rip is to be paid; what it throws is the notice. */
    deciding: (work: () => Promise<void>) => move("paying", work),
    /** The guard is asked before a hold, before the wallet is asked, and once it has answered. */
    pay: (pack: OfferedPack["pack"], guard: PayGuard) =>
      move("paying", async (s) => {
        await guard.before();
        if (s.look.reveal === "review") change({ reviewing: true });
        try {
          await ports.rip(s, pack, guard);
        } catch (error) {
          change({ reviewing: false });
          if (walletDeclined(error)) {
            // Cancellation races this read. The window follows a live hold until the server releases it.
            await Promise.resolve(cache.refresh()).catch(() => undefined);
          }
          throw error;
        }
      }),
  };
}
export type AppRun = ReturnType<typeof openAppCheckout>;
