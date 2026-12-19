import type { PurchaseView } from "@/lib/purchaseView";
import type { BulkBuyback } from "../cards";
import { sessionRefused } from "../checkout/api";
import { checkoutError } from "../checkout/offer";
import { BALANCE_CHANGED, CHANGED, checkPayment, destinationOf, PREVIOUS_SWAP } from "../checkout/payment";
import type { PublicSessionView } from "../checkout/session";
import { NETWORKS } from "../config";
import { PackStillOpening, type Ripped, type RipStage, UNCONFIRMED } from "../flow";
import { formatShortfall } from "../money";
import type { Compose } from "../packOneApproval";
import type { Pack } from "../packs";
import { ripAction, shortHint } from "../ripAction";
import { packTerms } from "../ripAgain";
import { DECLINED, walletDeclined } from "../rpcRetry";
import { WSOL_MINT } from "../tokenVerdict";
import type { JourneyScreen } from "./journey";
import type { CheckoutPorts } from "./ports";
import type { PayGuard, RipPayments } from "./ripAttempt";
import type { CheckoutState } from "./session";
import { openingStep, shelfStep } from "./shelfStep";
import { ripStopped, type WalletPayments } from "./walletPayments";
import { CHECKING_PAYMENT, declinedHold, NO_SECRET, PACK_OPENING } from "./words";

type Input = "unpaid" | "pending" | "swapped";
type Stage = "confirming" | "opening";
type Tear = {
  problem?: (message?: string) => void;
  setStage: (stage: RipStage) => void;
  expect: (card: Ripped["card"]) => void;
  fail: (message?: string) => void;
  deliver: (reveal: Pick<Ripped, "card">) => void;
};
export type ShelfPorts = {
  payments?: RipPayments;
  connect: () => void;
  requireWallet: () => void;
  live: () => Promise<{ packs: Pack[]; balance: bigint }>;
  retryBalance: () => Promise<void>;
  /** Reads the wallet's purchase record again. */
  retryPayments: () => void;
  /** Re-reads the page's published design when checkout says it changed. */
  refreshPage?: () => void;
  input: (id: string) => Promise<Input>;
  send: (id: string, signed: Uint8Array, height: bigint) => Promise<string>;
  /** Opens the sheet that offers a swap for what the wallet is short of `due`. */
  show: (due: bigint) => void;
  resumeAt: (id: string) => void;
  drop: () => void;
  resume: (id: string, card: string) => void;
  begin: (pack: Pack, session: PublicSessionView, stage?: Stage) => Tear;
  /** Given `compose`, the Pack is paid by the one transaction it builds: a swap in front of the Pack's payment. */
  rip: (
    pack: Pack,
    session: PublicSessionView,
    tear: Tear,
    guard: PayGuard,
    compose?: Compose,
  ) => Promise<Ripped>;
  save: (reveal: Ripped, wallet: string) => void;
  price: (address: string) => Promise<BulkBuyback | null | undefined>;
};
export type ShelfFacts = {
  mint: string;
  code: string;
  community?: { page: string; revision: number; source: "button" | "page" };
  wallet?: string;
  balance?: bigint;
  balanceFailed?: boolean;
  starterOnItsWay?: boolean;
  starterRefusal?: string;
  packs?: Pack[];
  failed?: boolean;
  hydrated: boolean;
  loading?: boolean;
  error?: unknown;
  heldElsewhere: boolean | undefined;
  /** What the wallet's own purchase record holds back, in every tab and whatever the address names. */
  payments: WalletPayments;
  /** That record could not be read: not known, which is never "nothing owed". */
  paymentsFailed?: boolean;
  input?: Input;
  inputFailed?: boolean;
};
/** The payment the page shows above its Packs: the checkout's own, or one from the wallet's purchase record. */
export type Recovery =
  | { session: PublicSessionView | undefined; words?: string; check?: () => void; purchase?: undefined }
  | { purchase: PurchaseView; session?: undefined; words?: undefined; check?: undefined };
const soldOutPack = (pack: Pack) =>
  pack.tiers.some((tier) => tier.odds > 0 && tier.stock !== undefined && tier.stock <= 0);
const isPageChanged = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error as { code?: unknown }).code === "PAGE_CHANGED";
export const CHECKING_SWAP = "Checking your last swap. No new payment is needed yet.";
const BALANCE_UNREAD =
  "Kasor can't read your USDC balance right now. Check your connection, then tap Rip again.";
const NOT_OFFERED = "This Pack is not on sale. Pick another from the token's Packs.";
const PAYMENTS_UNREAD =
  "Kasor can't read your payments right now, so it can't tell whether one is still open. Check your connection, then tap Rip again.";

/** How long the token page waits over a paid Pack from its address: as long as a Rip follows its purchase. */
const WAIT_MS = 240_000;

export function checkoutShelf(
  ports: CheckoutPorts,
  state: () => CheckoutState,
  change: (next: Partial<CheckoutState>) => void,
  fail: (error: unknown) => void,
  journey: () => JourneyScreen,
  active: () => boolean,
) {
  const { server, cache, swapsLive, clock } = ports;
  let refund: PublicSessionView | undefined;
  /** The checkout as it read when a Rip gave up following its payment: only a later read can show that payment ended. */
  let gaveUpOn: PublicSessionView | undefined;
  let tried = false;
  let ripping = false;
  let waiting: { tear?: Tear; stage: Stage; end: number; stop: () => void } | undefined;
  let refreshed: string | undefined;
  let sending = false;
  // The opening layer belongs to the paid Pack and survives navigation away from the shelf.
  function watch() {
    const current = waiting;
    if (!current) return;
    current.stop = clock.everySecond(() => {
      if (clock.now() < current.end || waiting !== current) return;
      current.stop();
      waiting = undefined;
      ripping = false;
      current.tear?.fail();
      change({
        waitTimedOut: true,
        notice:
          current.stage === "opening"
            ? "Your Pack is paid for and still opening. Tap Check Pack or look in Your Cards."
            : "Your payment is still being checked. Tap Check Pack to check again.",
      });
    });
  }
  function shelf(f: ShelfFacts, io: ShelfPorts) {
    const { session, queued, busy, notice, waitTimedOut, stillOpening } = state();
    /** A paid Pack that cannot open now says why itself (`session.stuck`): nothing here calls it opening. */
    const stuck = !!session?.stuck;
    const id = cache.id();
    const refused = !!id && sessionRefused(f.error);
    const problem = id && f.error && !waitTimedOut ? checkoutError(f.error) : undefined;
    const retryWait =
      !stuck && (waitTimedOut || stillOpening) && (session?.state === "paid" || !!session?.confirming);
    const mint = session ? (session.destination ?? NETWORKS.mainnet.usdcMint) : f.mint;
    const code = session?.pack?.code ?? session?.confirming?.code ?? f.code;
    const pack = f.packs?.find((p) => p.code === code);
    const soldOut = pack && soldOutPack(pack);
    const mismatch =
      session &&
      (session.kind !== "public" ||
        (session.state === "opened" && !session.confirming && session.destination !== destinationOf(f.mint)));
    const step: JourneyScreen = !f.hydrated
      ? { kind: "loading" }
      : id && !session && f.error
        ? { kind: "failed", message: checkoutError(f.error) }
        : id
          ? journey()
          : { kind: "pay" };
    const screen: JourneyScreen =
      step.kind !== "pay"
        ? step
        : mismatch
          ? { kind: "failed", message: "This link does not match your checkout. Continue from Your Cards." }
          : mint === WSOL_MINT || soldOut || f.failed || (f.packs && !pack)
            ? {
                kind: "failed",
                message: soldOut
                  ? "This Pack is sold out."
                  : mint === WSOL_MINT
                    ? "SOL is not offered as a sale destination yet."
                    : NOT_OFFERED,
              }
            : !pack || (id && f.loading)
              ? { kind: "loading" }
              : step;
    // A reload has the session id before its first read, tab lock or rip layer is ready.
    const checking =
      id && (!session || (session.state === "opened" && (stillOpening || f.loading || f.error)));
    const wait =
      refused || waitTimedOut
        ? undefined
        : session?.state === "paid" || session?.state === "revealed"
          ? PACK_OPENING
          : checking || session?.confirming
            ? CHECKING_PAYMENT
            : undefined;
    /** Any Pack's Rip as this wallet would see it; the selected Pack's is `ripButton`. */
    const actionFor = (price: number | undefined) =>
      ripAction({
        price,
        hasWallet: !!f.wallet,
        balance: f.balance,
        leaving: false,
        starterOnItsWay: !!f.starterOnItsWay,
        swaps: swapsLive && destinationOf(mint) !== null,
      });
    const action = actionFor(f.packs?.find((item) => item.code === f.code)?.price);
    const stopped = ripStopped(f.payments, code);
    /** A payment of this wallet that stops a Rip for this Pack, by its purchase record. */
    const stoppedBy = typeof stopped === "object" ? stopped : undefined;
    const paymentsUnread = !!f.wallet && stopped === "unknown";
    /** The checkout in the address is waiting on a payment of its own: no Pack is sold over it. */
    const sessionBlocked = !!wait || !!retryWait || !!session?.pack || !!session?.confirming;
    const paymentBlocked = sessionBlocked || !!stoppedBy;
    const blockedFor = (other: string) => sessionBlocked || typeof ripStopped(f.payments, other) === "object";
    const shortOf = !paymentBlocked && action.note === "short" && !action.offer && pack;
    function checkPack() {
      if (f.wallet !== undefined && session?.wallet !== f.wallet) return;
      if (!retryWait || !active() || id !== cache.id() || session !== state().session) return;
      tried = false;
      change({ waitTimedOut: false, stillOpening: false, notice: undefined });
    }
    const notReady =
      screen.kind === "loading" ||
      (!!f.wallet && f.balance === undefined && !f.balanceFailed) ||
      (paymentsUnread && !f.paymentsFailed);
    const pendingInput = swapsLive && id && (!f.input || f.input === "pending" || f.inputFailed);
    async function opened(address: string, newInput: boolean) {
      // A settled swap remains recorded on its checkout. A new shortfall needs its own input record.
      if (!newInput && cache.current()) return cache.read();
      if (!newInput && cache.id()) throw new Error("Wait for your checkout to load.");
      const fresh = await server.open(
        f.community
          ? { wallet: address, ...f.community }
          : { wallet: address, destination: destinationOf(mint) },
      );
      cache.saveSecret(fresh.session.id, fresh.secret);
      refund = undefined;
      cache.select(fresh.session.id);
      cache.put(fresh.session);
      change({ session: fresh.session });
      if (active()) io.resumeAt(fresh.session.id);
      return fresh.session;
    }
    /**
     * `seen` is the Pack as the buyer was shown it: the live offer must still be that one. `swapped`: the payment
     * carries its own swap, so the wallet's USDC is short of the Pack by design.
     */
    async function prepare(cost: bigint, kind: "payment" | "input" | "offer", seen = pack, swapped = false) {
      io.requireWallet();
      if (!f.wallet || !pack || !seen || mismatch) throw new Error(NOT_OFFERED);
      const wallet = f.wallet;
      const live = async () => {
        const { packs, balance } = await io.live();
        io.requireWallet();
        const listed = packs.find((p) => p.code === code);
        return {
          terms: listed && !soldOutPack(listed) ? packTerms(listed) : undefined,
          wallet,
          balance,
          mint,
          swaps: swapsLive,
          offer: listed,
        };
      };
      const read = live();
      // USDC that a fresh read shows pays the Pack: no swap is offered for money the wallet already holds.
      const paying = kind === "payment" || (kind === "offer" && (await read).balance >= cost);
      const [s, fresh] = await Promise.all([
        opened(wallet, kind === "offer" && !paying && f.input === "swapped"),
        read,
      ]);
      if (
        cache.id() !== s.id ||
        !cache.secret() ||
        s.kind !== "public" ||
        s.destination !== destinationOf(mint)
      )
        throw new Error(NO_SECRET);
      if (swapsLive) {
        const input = await io.input(s.id);
        if (input === "pending" || (!paying && input === "swapped")) throw new Error(PREVIOUS_SWAP);
      }
      io.requireWallet();
      if (!paying && !swapsLive) throw new Error(CHANGED);
      const order = { session: s, cost, offer: seen, mint, swaps: swapsLive, wallet };
      const covered = paying && !swapped;
      checkPayment(order, covered ? fresh : { ...fresh, balance: undefined });
      return {
        s,
        paying,
        balance: fresh.balance,
        check: async () => {
          const now = await live();
          checkPayment(order, swapped ? { ...now, balance: undefined } : now);
        },
      };
    }
    /** `compose`: pay with the one transaction it builds, a swap in front of the Pack's payment. */
    async function pay(input = false, compose?: Compose) {
      if (wait || refused || waitTimedOut || stoppedBy || paymentsUnread) return false;
      if (!active() || id !== cache.id() || !pack || !f.wallet || state().busy || ripping) return false;
      const attempt = io.payments?.current();
      if (attempt && (!attempt.canPay || attempt.pack.code !== pack.code || attempt.wallet !== f.wallet))
        return false;
      change({ busy: "checking", notice: undefined });
      const due = attempt?.terms.price ?? packTerms(pack).price;
      try {
        const { s, paying, balance, check } = await prepare(
          due,
          input ? "offer" : "payment",
          attempt?.pack,
          !!compose,
        );
        if (!active() || attempt?.cancelled) return false;
        if (!paying) {
          if (f.input === "swapped")
            change({ notice: `You need ${formatShortfall(due - balance)} more USDC.` });
          io.show(due);
          return false;
        }
        tried = true;
        const chosen = attempt?.pack ?? pack;
        const tear = io.begin(chosen, s);
        ripping = true;
        try {
          const reveal = await io.rip(
            chosen,
            s,
            {
              ...tear,
              setStage(stage) {
                if (stage === "confirming") cache.put({ ...s, confirming: { code } });
                tear.setStage(stage);
              },
            },
            {
              async before() {
                await check();
                if (attempt && !attempt.approvePack()) throw new Error(CHANGED);
              },
              // The Pack or the wallet may have changed while the wallet was asked, and a tab hidden behind a wallet
              // app shows an old list: a fresh read decides whether the answer is sent.
              async after() {
                await check();
                if (attempt && !attempt.canPay) throw new Error(CHANGED);
                attempt?.paid();
              },
            },
            compose,
          );
          io.save(reveal, s.wallet);
          tear.deliver(reveal);
          return true;
        } catch (error) {
          ripping = false;
          tear.fail();
          if (error instanceof PackStillOpening) {
            gaveUpOn = state().session;
            change({ stillOpening: true, notice: error.message });
          } else if (walletDeclined(error)) change({ notice: DECLINED });
          else {
            if (isPageChanged(error)) io.refreshPage?.();
            fail(error);
          }
          return false;
        } finally {
          cache.changed(s.wallet);
          await cache.refresh();
        }
      } catch (error) {
        if (isPageChanged(error)) io.refreshPage?.();
        fail(error);
        return false;
      } finally {
        change({ busy: undefined });
      }
    }
    async function rip(retried = false) {
      if (paymentBlocked || refused) return;
      if (!active() || id !== cache.id() || state().busy || state().queued || ripping) return;

      if (!pack) return;
      if (screen.kind === "failed") return change({ notice: screen.message });
      if (!f.wallet) return io.connect();
      if (pendingInput) return change({ notice: CHECKING_SWAP });
      if (paymentsUnread && f.paymentsFailed) {
        io.retryPayments();
        return change({ notice: PAYMENTS_UNREAD });
      }
      if (notReady) return change({ queued: { code, wallet: f.wallet, phase: "waiting" } });
      if (screen.kind !== "pay") return;
      if (f.balance === undefined) {
        if (retried) return change({ notice: BALANCE_UNREAD });
        const retry = { code, wallet: f.wallet, phase: "retrying" } as const;
        change({ queued: retry });
        try {
          await io.retryBalance();
        } finally {
          // A selection change can cancel this tap while its read is in flight.
          if (state().queued === retry) change({ queued: { ...retry, phase: "retried" } });
        }
        return;
      }
      if (action.offer) await pay(true);
      else if (!action.note) await pay();
    }
    async function press(resume?: "waiting" | "retried") {
      const payments = io.payments;
      if (paymentBlocked) {
        // A queued press whose Pack a payment now stops ends here, before anything was asked: the page shows that
        // payment and sells its other Packs.
        const queuedAttempt = resume ? payments?.current() : undefined;
        if (queuedAttempt && !queuedAttempt.sheet) {
          queuedAttempt.finish();
          queuedAttempt.close();
        }
        return;
      }
      if (!payments || !pack || !f.wallet) return rip(resume === "retried");
      const attempt = resume ? payments.current() : payments.start(pack, f.wallet);
      if (!attempt?.canPay) return;
      try {
        await rip(resume === "retried");
      } finally {
        if (!state().queued && !attempt.sheet) {
          attempt.finish();
          attempt.close();
        }
      }
    }
    async function sync() {
      if (!active() || id !== cache.id() || session !== state().session) return;
      const attempt = io.payments?.current();
      if (attempt?.select(f.code === pack?.code && !soldOut ? pack : undefined, f.wallet) === "changed")
        change({ notice: CHANGED });
      // A queued Rip belongs to the Pack and the wallet that pressed it.
      if (
        queued &&
        state().queued === queued &&
        (attempt?.cancelled ||
          queued.code !== f.code ||
          queued.code !== pack?.code ||
          queued.wallet !== f.wallet)
      )
        change({ queued: undefined });
      if (waitTimedOut && !retryWait) change({ waitTimedOut: false, notice: undefined });
      // An opened checkout holds no payment the server still expects; one the wallet sent itself may still land.
      if (
        stillOpening &&
        session !== gaveUpOn &&
        session?.state === "opened" &&
        !session.confirming &&
        !f.loading &&
        !f.error
      )
        change({ stillOpening: false, notice: UNCONFIRMED });
      if (refund && f.wallet && refund.wallet !== f.wallet) refund = undefined;
      if (session?.sale && f.wallet) cache.receipt(session, f.wallet);
      if (f.input === "swapped" && session?.state === "opened" && refreshed !== id) {
        refreshed = id;
        cache.changed(session.wallet);
      }
      let endedMessage: string | undefined;
      if (waiting && session && !refused) {
        const step = openingStep(session);
        const { tear, stage } = waiting;
        if (step.kind === "stage") {
          if (!tear && pack) waiting.tear = io.begin(pack, session, step.stage);
          else if (stage !== step.stage) tear?.setStage(step.stage);
          waiting.tear?.problem?.(problem);
          waiting.stage = step.stage;
          return;
        }
        waiting.stop();
        waiting = undefined;
        if (step.kind === "ended") {
          ripping = false;
          if (tear) tear.fail(step.message);
          else endedMessage = step.message;
        } else if (!tear) {
          io.resume(session.id, step.card.address);
          return;
        } else {
          const card = {
            ...step.card,
            imageUrl: step.card.imageUrl ?? undefined,
            insuredValue: undefined,
            rarity: undefined,
          };
          try {
            const buyback = await io.price(card.address).catch(() => undefined);
            io.save(
              {
                card,
                buyback: buyback?.available ? buyback.price : undefined,
                buybackEndsAt: buyback?.available ? buyback.expiresAt : undefined,
                packType: code,
                paymentSignature: session.pack?.signature ?? "",
                purchaseId: "",
              },
              session.wallet,
            );
          } finally {
            tear.deliver({ card });
          }
          return;
        }
      }
      const next = shelfStep({
        session,
        refused,
        heldElsewhere: f.heldElsewhere,
        holdsSecret: !!cache.secret(),
        wallet: f.wallet,
        ripping,
        tried,
        recorded:
          f.payments.known &&
          f.payments.unresolved.some((p) => !!p.signature && p.signature === session?.pack?.signature),
      });
      if (id && next === "drop") {
        if (waiting) {
          waiting.stop();
          waiting.tear?.fail();
          waiting = undefined;
          ripping = false;
        }
        attempt?.select();
        if (session?.state === "paid" && session.stuck?.kind === "refunded") refund = session;
        cache.select(undefined);
        tried = false;
        refreshed = undefined;
        change({
          session: undefined,
          stillOpening: false,
          waitTimedOut: false,
          notice: refused ? checkoutError(f.error) : endedMessage,
          queued: undefined,
        });
        io.drop();
        return;
      }
      if (endedMessage) change({ notice: endedMessage });
      if (next === "resume" && session?.card) {
        ripping = true;
        io.resume(session.id, session.card.address);
        return;
      }
      if (next === "wait" && session) {
        const step = openingStep(session);
        if (step.kind !== "stage") return;
        tried = true;
        ripping = true;
        waiting = {
          end: clock.now() + WAIT_MS,
          tear: pack ? io.begin(pack, session, step.stage) : undefined,
          stage: step.stage,
          stop: () => {},
        };
        waiting.tear?.problem?.(problem);
        watch();
        return;
      }
      if (queued && state().queued === queued && queued.phase !== "retrying" && !notReady) {
        change({ queued: undefined });
        await press(queued.phase);
      }
    }
    /** The checkout in the address speaks for its own payment; every other is shown from the wallet's record. */
    const own: Recovery | undefined = sessionBlocked
      ? {
          session,
          words: (retryWait || stillOpening) && typeof notice === "string" ? notice : wait,
          check:
            retryWait && (f.wallet === undefined || session?.wallet === f.wallet) ? checkPack : undefined,
        }
      : !id && refund && refund.wallet === f.wallet
        ? { session: refund }
        : undefined;
    const isOwn = (p: PurchaseView) =>
      !!session &&
      (session.pack
        ? p.signature === session.pack.signature
        : !!session.confirming && p.payment === "accepted");
    const others = f.payments.known ? f.payments.unresolved.filter((p) => !isOwn(p)) : [];
    const recoveries: Recovery[] = [...(own ? [own] : []), ...others.map((purchase) => ({ purchase }))];
    if (!recoveries.length && f.payments.known && f.payments.refunded[0])
      recoveries.push({ purchase: f.payments.refunded[0] });
    return {
      id,
      mint,
      sync,
      rip: () => press(),
      pay: (compose?: Compose) => pay(false, compose),
      notice:
        problem ??
        (stuck && (stillOpening || waitTimedOut)
          ? undefined
          : (declinedHold(notice, session?.confirming?.holdUntil) ??
            (typeof notice === "string" ? notice : undefined))),
      pending: busy === "checking" || !!queued,
      actionFor,
      paymentBlocked,
      blockedFor,
      recovery: recoveries[0],
      recoveries,
      ripButton: {
        label: action.label,
        disabled: paymentBlocked || (!!action.note && !action.offer),
        hint: shortOf
          ? shortHint({ price: shortOf.price, balance: f.balance, starterRefusal: f.starterRefusal })
          : undefined,
        /** The hint is the balance's own explanation, which a compact row of Packs leaves out. */
        balanceHint: !!shortOf && !(f.starterRefusal && !f.balance),
      },
      /**
       * The wallet's USDC now, while the press's attempt may still pay, its Pack is the one pressed and that USDC is short
       * of its price.
       */
      async check(due: bigint) {
        const attempt = io.payments?.current();
        const seen = attempt?.pack ?? pack;
        if (
          !active() ||
          !id ||
          id !== cache.id() ||
          !seen ||
          packTerms(seen).price !== due ||
          sending ||
          (attempt && !attempt.canPay)
        )
          throw new Error(CHANGED);
        const { balance } = await prepare(due, "input", seen);
        if (balance >= due) throw new Error(BALANCE_CHANGED);
        return balance;
      },
      async send(signed: Uint8Array, height: bigint) {
        io.requireWallet();
        if (!active() || !id || id !== cache.id() || sending) throw new Error("Checkout unavailable");
        sending = true;
        try {
          return await io.send(id, signed, height);
        } finally {
          sending = false;
        }
      },
    };
  }
  return shelf;
}
