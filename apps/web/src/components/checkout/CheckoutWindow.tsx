"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useApprovalWait } from "@/components/useApprovalWait";
import { NotSent } from "@/lib/chain";
import { sessionRefused } from "@/lib/checkout/api";
import { inputPayment } from "@/lib/checkout/inputPayment";
import { cardFacts, checkoutScene } from "@/lib/checkout/look";
import { checkoutError, offeredPacks, packListShown } from "@/lib/checkout/offer";
import { BALANCE_CHANGED, CHANGED, NOT_ENOUGH_USDC, PREVIOUS_SWAP } from "@/lib/checkout/payment";
import { type AppRun, openAppCheckout } from "@/lib/checkoutRun/app";
import { appPorts } from "@/lib/checkoutRun/appPorts";
import { type AppFacts, appScreen } from "@/lib/checkoutRun/appScreen";
import { paymentPorts } from "@/lib/checkoutRun/paymentPorts";
import { type RipAttempt, ripPayments } from "@/lib/checkoutRun/ripAttempt";
import { NETWORK, type Network } from "@/lib/config";
import { buybackRead, cardDataRead } from "@/lib/data/cards";
import {
  checkoutDepositRead,
  checkoutSessionRead,
  checkoutWaitingRead,
  sessionInterval,
  sessionSettling,
} from "@/lib/data/checkout";
import { SHOWN_FOR } from "@/lib/data/client";
import { usePackList } from "@/lib/data/packs";
import { useUsdcBalance } from "@/lib/data/wallet";
import { BACK_SOON, originWait } from "@/lib/originWait";
import { packTerms } from "@/lib/ripAgain";
import { CHECKOUT } from "@/lib/routes";
import { swapsOn } from "@/lib/tokenSwap";
import { answering } from "@/lib/wallet/wait";
import { useRip } from "../RipProvider";
import { AttemptSheet } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import { type CheckoutMoves, CheckoutView } from "./CheckoutView";

export const REVIEW_MS = 2400;
type Payment = Pick<CheckoutMoves, "connect" | "pay" | "payWithToken">;
export function AppWindow({
  run,
  facts,
  network,
  payment,
}: {
  run: AppRun;
  facts: AppFacts;
  network: Network;
  payment?: Payment;
}) {
  const waiting = useSyncExternalStore(originWait.subscribe, originWait.active, () => false);
  const state = useSyncExternalStore(run.subscribe, run.state, run.state);
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) run.restored();
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, [run]);
  const screen = appScreen(state, facts, swapsOn(network));
  const reviewed = screen.kind === "review" && screen.facts !== "reading" ? screen.card.address : undefined;
  useEffect(() => {
    if (!reviewed) return;
    const timer = setTimeout(run.skipReview, REVIEW_MS);
    return () => clearTimeout(timer);
  }, [reviewed, run]);
  const done = () => run.done(facts.failed);
  const approval = useApprovalWait(
    !state.busy && !state.quote ? state.session?.approval : undefined,
    run.refreshApproval,
  );
  if (waiting || approval)
    return (
      <main className="page">
        <p role="status">{waiting ? BACK_SOON : approval}</p>
      </main>
    );
  return (
    <CheckoutView
      app={state.session?.app}
      screen={screen}
      network={network}
      on={{
        connect: () => payment?.connect(),
        pay: (code) => payment?.pay(code),
        payWithToken: (code) => payment?.payWithToken(code),
        sell: () => void run.sell(facts),
        swap: () => void run.swap(facts),
        retryDeposit: () => facts.retryDeposit?.(),
        checkAgain: () => void run.checkAgain(),
        keep: () => void run.keep(),
        continueWaiting: () => {
          if (facts.waiting) void run.continueInto(facts.waiting.id);
        },
        skipWaiting: run.skip,
        skipReview: run.skipReview,
        back: done,
        done,
      }}
    />
  );
}

export function CheckoutWindow() {
  const params = useSearchParams();
  const router = useRouter();
  const data = useQueryClient();
  const ripper = useRip();
  const { wallet: connected, openConnect, starterOnItsWay } = useWallet();
  // Every approval in the window ends, so no step waits on a wallet for good.
  const wallet = useMemo(() => connected && answering(connected), [connected]);
  const id = params.get("session") ?? undefined;
  const mode = params.get("mode") === "redirect" ? "redirect" : "popup";
  const nonce = params.get("nonce") ?? "";
  const latest = useRef({ wallet, router, ripper });
  useLayoutEffect(() => {
    latest.current = { wallet, router, ripper };
  }, [wallet, router, ripper]);
  const address = wallet?.address;
  const run = useMemo(
    () =>
      openAppCheckout(
        appPorts(
          data,
          id,
          address,
          () => latest.current.wallet,
          { mode, nonce },
          (next) =>
            latest.current.router.replace(
              `${CHECKOUT}?${new URLSearchParams({ session: next, mode, nonce })}`,
            ),
          { begin: (...args) => latest.current.ripper.begin(...args) },
        ),
      ),
    [data, id, address, nonce, mode],
  );
  const { stillOpening, revisedPrice } = useSyncExternalStore(run.subscribe, run.state, run.state);
  const read = useQuery({
    ...checkoutSessionRead(id),
    refetchInterval: (q) =>
      sessionInterval(
        sessionSettling(q.state.data, !!stillOpening),
        q.state.fetchFailureReason ?? q.state.error,
      ),
  });
  const s = read.data;
  const problem = read.failureReason ?? read.error;
  const packList = usePackList(undefined, { live: true });
  const listed = packListShown(packList.packs, packList.failed);
  const packs = listed.kind === "read" ? offeredPacks(s?.packs ?? [], listed.packs) : undefined;
  const { balance } = useUsdcBalance(wallet?.address);
  const price = useQuery({
    ...buybackRead(s?.card?.address ?? ""),
    enabled: s?.state === "revealed" && !!s.card,
    refetchInterval: (q) => (q.state.data?.available === false ? SHOWN_FOR.buybackWaiting : false),
  });
  const buyback = revisedPrice ?? (price.data?.available ? price.data.price : undefined);
  const showFacts = s?.state === "revealed" && !!s.card && checkoutScene(s.look, s.app).facts;
  const record = useQuery({ ...cardDataRead(s?.card?.address ?? ""), enabled: showFacts });
  const waiting = useQuery({
    ...checkoutWaitingRead(id ?? "", wallet?.address ?? ""),
    enabled: s?.state === "opened" && !!id && !!wallet,
  });
  const amount = s?.app.depositToken
    ? s.state === "revealed"
      ? buyback
      : s.state === "sold" && s.sale
        ? BigInt(s.sale.amount)
        : undefined
    : undefined;
  const deposit = useQuery({
    ...checkoutDepositRead(id ?? "", amount),
    enabled: amount !== undefined && !!id,
  });
  // One payment attempt per press of Rip, held to the Pack as it was shown and the wallet that pressed.
  const [payments] = useState(ripPayments);
  const attempt = useSyncExternalStore(payments.subscribe, payments.current, payments.current);
  const [swappedOnly, setSwappedOnly] = useState(false);
  const [, showSheet] = useReducer((shown: number) => shown + 1, 0);
  const pays = useMemo(() => paymentPorts(data, wallet), [data, wallet]);
  const now = useRef({ run, pays, wallet, codes: s?.packs ?? [] });
  useLayoutEffect(() => {
    now.current = { run, pays, wallet, codes: s?.packs ?? [] };
    if (!attempt || !packs) return;
    const shown = packs.find((o) => o.pack.code === attempt.pack.code)?.pack;
    if (attempt.select(shown, wallet?.address) === "changed") run.refuse(CHANGED);
  });
  // A window that is gone asks for nothing more and sends no answer it is still owed.
  useEffect(
    () => () => {
      payments.current()?.select();
    },
    [payments],
  );
  /** Ends the attempt unless a fresh read still offers its Pack as it was pressed, to the wallet that pressed. */
  const check = async (attempt: RipAttempt) => {
    const { packs: fresh, balance } = await now.current.pays.live();
    attempt.select(
      offeredPacks(now.current.codes, fresh).find((o) => o.pack.code === attempt.pack.code)?.pack,
      now.current.wallet?.address,
    );
    if (!attempt.canPay) throw new Error(CHANGED);
    return balance;
  };
  /** The Pack is still the one pressed and a fresh read of the wallet's USDC covers it. */
  const covered = async (attempt: RipAttempt) => {
    if ((await check(attempt)) < attempt.terms.price) throw new Error(NOT_ENOUGH_USDC);
  };
  const payAttempt = async (attempt: RipAttempt) =>
    attempt.approvePack() &&
    now.current.run.pay(attempt.pack, {
      before: () => covered(attempt),
      async after() {
        await covered(attempt);
        attempt.paid();
      },
    });
  const payAndEnd = (attempt: RipAttempt) =>
    payAttempt(attempt).finally(() => {
      attempt.finish();
      attempt.close();
    });
  const start = (code: string) => {
    const offer = packs?.find((o) => o.pack.code === code);
    if (!offer) return;
    if (!wallet) return void openConnect();
    setSwappedOnly(false);
    const started = payments.start(offer.pack, wallet.address);
    return started && { attempt: started, cost: offer.cost };
  };
  /** A swap this window sent and has not seen land is asked about before another is offered. */
  const noSwapOnItsWay = async () => {
    if (!id) return;
    const input = await now.current.pays.input(id);
    if (input === "pending") throw new Error(PREVIOUS_SWAP);
    // Its USDC is counted in the fresh balance, so what is still short is a new swap's to cover.
    if (input === "swapped") inputPayment(id).forgetLanded();
  };
  /** A press on a Pack the window's balance cannot pay: USDC that a fresh read shows pays it, a token otherwise. */
  const payOrSwap = async ({ attempt, cost }: { attempt: RipAttempt; cost: bigint }) => {
    let covered = false;
    const decided = await run.deciding(async () => {
      covered = (await check(attempt)) >= cost;
      if (!covered) await noSwapOnItsWay();
    });
    if (decided && covered) return payAndEnd(attempt);
    if (decided && attempt.canPay) {
      attempt.sheet = { due: cost };
      return showSheet();
    }
    attempt.finish();
    attempt.close();
  };
  // The sheet stays while its attempt does, whatever the wallet does meanwhile: its result is Ben's to read and close.
  const tokenPaySheet = attempt?.sheet ? (
    <AttemptSheet
      key={attempt.number}
      attempt={attempt}
      purpose="pack"
      wallet={wallet}
      swaps={swapsOn(NETWORK)}
      rip={async () => {
        const paid = await payAttempt(attempt);
        if (!paid) setSwappedOnly(true);
        return paid;
      }}
      checkout={{
        async check(due) {
          if (packTerms(attempt.pack).price !== due) throw new Error(CHANGED);
          const balance = await check(attempt);
          if (balance >= due) throw new Error(BALANCE_CHANGED);
          await noSwapOnItsWay();
          return balance;
        },
        send: (signed, height) => {
          if (!id) throw new NotSent("Checkout unavailable");
          return now.current.pays.send(id, signed, height);
        },
      }}
    />
  ) : null;
  const facts: AppFacts = {
    cardFacts: showFacts ? cardFacts(record) : undefined,
    failed: !id
      ? "This checkout link names no session. Open it again from the app."
      : sessionRefused(problem)
        ? checkoutError(problem)
        : undefined,
    readProblem: problem ? checkoutError(problem) : undefined,
    packs,
    packError: listed.kind === "failed" ? listed.error : undefined,
    wallet: wallet ? { name: wallet.name, balance, adding: starterOnItsWay } : undefined,
    waiting: waiting.data?.[0],
    swappedOnly,
    buyback,
    retryDeposit: () => void deposit.refetch(),
    priceError: price.error ? checkoutError(price.error) : undefined,
    deposit: amount === undefined ? undefined : (deposit.data ?? (deposit.isError ? undefined : "reading")),
  };
  return (
    <>
      {tokenPaySheet}
      <AppWindow
        run={run}
        facts={facts}
        network={NETWORK}
        payment={{
          connect: openConnect,
          pay: (code) => {
            const started = start(code);
            if (started) void payAndEnd(started.attempt);
          },
          payWithToken: (code) => {
            const started = start(code);
            if (started) void payOrSwap(started);
          },
        }}
      />
    </>
  );
}
