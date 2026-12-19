import type { BulkBuyback } from "../cards";
import { sessionRefused } from "../checkout/api";
import { checkoutError } from "../checkout/offer";
import { CHANGED, checkPayment, destinationOf } from "../checkout/payment";
import type { PublicSessionView } from "../checkout/session";
import { NETWORKS } from "../config";
import { PackStillOpening, type Ripped, type RipStage } from "../flow";
import type { Compose } from "../packOneApproval";
import type { Pack } from "../packs";
import { ripAction, shortHint } from "../ripAction";
import { packTerms } from "../ripAgain";
import { DECLINED, walletDeclined } from "../rpcRetry";
import { WSOL_MINT } from "../tokenVerdict";
import type { JourneyScreen } from "./journey";
import type { CheckoutPorts } from "./ports";
import type { CheckoutState } from "./session";
import { openingStep, shelfStep } from "./shelfStep";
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
  connect: () => void;
  requireWallet: () => void;
  live: () => Promise<{ packs: Pack[]; balance: bigint }>;
  retryBalance: () => Promise<void>;
  input: (id: string) => Promise<Input>;
  send: (id: string, signed: Uint8Array, height: bigint) => Promise<string>;
  show: (due: bigint, whole: boolean) => void;
  resumeAt: (id: string) => void;
  drop: () => void;
  resume: (id: string, card: string) => void;
  begin: (pack: Pack, session: PublicSessionView, stage?: Stage) => Tear;
  /** Given `compose`, the Pack is paid by the one transaction it builds: a swap in front of the Pack's payment. */
  rip: (
    pack: Pack,
    session: PublicSessionView,
    tear: Tear,
    check: () => Promise<void>,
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
  input?: Input;
  inputFailed?: boolean;
};
const soldOutPack = (pack: Pack) =>
  pack.tiers.some((tier) => tier.odds > 0 && tier.stock !== undefined && tier.stock <= 0);
export const CHECKING_SWAP = "Checking your last swap. No new payment is needed yet.";
const BALANCE_UNREAD =
  "Kasor can't read your USDC balance right now. Check your connection, then tap Rip again.";
const NOT_OFFERED = "This Pack is not on sale. Pick another from the token's Packs.";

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
    const retryWait = waitTimedOut && (session?.state === "paid" || !!session?.confirming);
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
    const checking = id && (!session || (session.state === "opened" && (f.loading || f.error)));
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
    const action = actionFor(pack?.price);
    const shortOf = !wait && !retryWait && action.note === "short" && !action.offer && pack;
    const notReady = screen.kind === "loading" || (!!f.wallet && f.balance === undefined && !f.balanceFailed);
    const pendingInput = swapsLive && id && (!f.input || f.input === "pending" || f.inputFailed);
    async function opened(address: string) {
      if (cache.current()) return cache.read();
      if (cache.id()) throw new Error("Wait for your checkout to load.");
      const fresh = await server.open(
        f.community
          ? { wallet: address, ...f.community }
          : { wallet: address, destination: destinationOf(mint) },
      );
      cache.saveSecret(fresh.session.id, fresh.secret);
      cache.select(fresh.session.id);
      cache.put(fresh.session);
      change({ session: fresh.session });
      if (active()) io.resumeAt(fresh.session.id);
      return fresh.session;
    }
    /** `swapped`: the payment carries its own swap, so the wallet's USDC is short of the Pack by design. */
    async function prepare(cost: bigint, kind: "payment" | "input", swapped = false) {
      io.requireWallet();
      if (!f.wallet || !pack || mismatch) throw new Error(NOT_OFFERED);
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
      const [s, fresh] = await Promise.all([opened(wallet), live()]);
      if (
        cache.id() !== s.id ||
        !cache.secret() ||
        s.kind !== "public" ||
        s.destination !== destinationOf(mint)
      )
        throw new Error(NO_SECRET);
      if (swapsLive) {
        const input = await io.input(s.id);
        if (input === "pending" || (kind === "input" && input === "swapped"))
          throw new Error("Check your previous swap before paying.");
      }
      io.requireWallet();
      if (kind === "input" && !swapsLive) throw new Error(CHANGED);
      const order = { session: s, cost, offer: pack, mint, swaps: swapsLive, wallet };
      const held = kind === "payment" && !swapped;
      checkPayment(order, held ? fresh : { ...fresh, balance: undefined });
      return {
        s,
        balance: fresh.balance,
        check: async () => {
          const now = await live();
          checkPayment(order, swapped ? { ...now, balance: undefined } : now);
        },
      };
    }
    /** `compose`: pay with the one transaction it builds, a swap in front of the Pack's payment. */
    async function pay(input = false, compose?: Compose) {
      if (wait || refused || waitTimedOut) return false;
      if (!active() || id !== cache.id() || !pack || !f.wallet || state().busy || ripping) return false;
      change({ busy: "checking", notice: undefined });
      const due = packTerms(pack).price;
      try {
        const { s, balance, check } = await prepare(due, input ? "input" : "payment", !!compose);
        if (!active()) return false;
        if (input) {
          io.show(due, balance >= due);
          return false;
        }
        tried = true;
        const tear = io.begin(pack, s);
        ripping = true;
        try {
          const reveal = await io.rip(
            pack,
            s,
            {
              ...tear,
              setStage(stage) {
                if (stage === "confirming") cache.put({ ...s, confirming: { code } });
                tear.setStage(stage);
              },
            },
            check,
            compose,
          );
          io.save(reveal, s.wallet);
          tear.deliver(reveal);
          return true;
        } catch (error) {
          ripping = false;
          tear.fail();
          if (error instanceof PackStillOpening) change({ stillOpening: true, notice: error.message });
          else if (walletDeclined(error)) change({ notice: DECLINED });
          else fail(error);
          return false;
        } finally {
          cache.changed(s.wallet);
          await cache.refresh();
        }
      } catch (error) {
        fail(error);
        return false;
      } finally {
        change({ busy: undefined });
      }
    }
    async function rip(retried = false) {
      if (wait || refused) return;
      if (!active() || id !== cache.id() || state().busy || state().queued || ripping) return;
      if (retryWait) {
        tried = false;
        change({ waitTimedOut: false, notice: undefined });
        return;
      }
      if (!pack) return;
      if (screen.kind === "failed") return change({ notice: screen.message });
      if (!f.wallet) return io.connect();
      if (pendingInput) return change({ notice: CHECKING_SWAP });
      if (notReady) return change({ queued: { code, phase: "waiting" } });
      if (screen.kind !== "pay") return;
      if (f.balance === undefined) {
        if (retried) return change({ notice: BALANCE_UNREAD });
        const retry = { code, phase: "retrying" } as const;
        change({ queued: retry });
        try {
          await io.retryBalance();
        } finally {
          // A selection change can cancel this tap while its read is in flight.
          if (state().queued === retry) change({ queued: { code, phase: "retried" } });
        }
        return;
      }
      if (action.offer) {
        if (f.input !== "swapped") await pay(true);
      } else if (!action.note) await pay();
    }
    async function sync() {
      if (!active() || id !== cache.id() || session !== state().session) return;
      if (queued && state().queued === queued && (queued.code !== f.code || queued.code !== pack?.code))
        change({ queued: undefined });
      if (waitTimedOut && !retryWait) change({ waitTimedOut: false, notice: undefined });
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
      });
      if (id && next === "drop") {
        if (waiting) {
          waiting.stop();
          waiting.tear?.fail();
          waiting = undefined;
          ripping = false;
        }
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
        await rip(queued.phase === "retried");
      }
    }
    return {
      id,
      mint,
      sync,
      rip: () => rip(),
      pay: (compose?: Compose) => pay(false, compose),
      notice:
        problem ??
        (stuck && (stillOpening || waitTimedOut)
          ? undefined
          : (declinedHold(notice, session?.confirming?.holdUntil) ??
            (typeof notice === "string" ? notice : undefined))),
      pending: busy === "checking" || !!queued,
      actionFor,
      /** Whether a press or a held payment owns the checkout now, so no other Pack's Rip may start: read at the press. */
      paymentBlocked: () => {
        const now = state();
        return (
          !!wait || !!now.session?.pack || !!now.session?.confirming || !!now.busy || !!now.queued || ripping
        );
      },
      showSheet: (!session || session.wallet === f.wallet) && screen.kind === "pay",
      ripButton: {
        label: retryWait ? "Check Pack" : action.label,
        disabled: !!wait || (!retryWait && !!action.note && !action.offer),
        hint:
          wait && !notice
            ? stuck
              ? undefined
              : wait
            : shortOf
              ? shortHint({ price: shortOf.price, balance: f.balance, starterRefusal: f.starterRefusal })
              : undefined,
        /** The hint is the balance's own explanation, which a compact row of Packs leaves out. */
        balanceHint: !!shortOf && !(f.starterRefusal && !f.balance),
      },
      /**
       * The wallet's USDC that goes toward the Pack now, while the Pack is still the one pressed: none of it when it
       * covers the price, as the token then pays for the whole Pack.
       */
      async check(due: bigint) {
        if (!active() || !id || id !== cache.id() || !pack || packTerms(pack).price !== due || sending)
          throw new Error(CHANGED);
        const { balance } = await prepare(due, "input");
        return balance >= due ? 0n : balance;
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
