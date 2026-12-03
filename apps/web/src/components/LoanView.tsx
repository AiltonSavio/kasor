"use client";

import { address } from "@solana/kit";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { usdcBalance } from "@/lib/chain";
import { readClaimBalance } from "@/lib/claim";
import { NETWORK } from "@/lib/config";
import { sendAndConfirmFailure } from "@/lib/errors";
import { fetchExitOf, fetchLastExit, type LoanExit } from "@/lib/exit";
import { KEEP_EXIT_READS_MS } from "@/lib/exitReads";
import { playerSettle, reclaimWithDebt, repayWithSwap, swapRepayBytes, warmExit } from "@/lib/exits";
import { describeError } from "@/lib/flow";
import { browserStore, recordSold, saleRecordFromExit, soldRecord } from "@/lib/history";
import { type LoanRef, lastLoan, loanKey, refOf } from "@/lib/loanRef";
import { fetchLoanForCard, type OpenLoan } from "@/lib/loans";
import { watchLoan } from "@/lib/loanWatch";
import { DEFAULT_MARKET } from "@/lib/markets";
import { formatOwed, formatUsdc } from "@/lib/money";
import { shownLiquidation } from "@/lib/perpWords";
import { phoenixLastFill } from "@/lib/phoenix";
import {
  fetchPhoenixFills,
  fetchPhoenixMarkPrice,
  fetchPhoenixTraderState,
  phoenixCloseDeps,
} from "@/lib/phoenixDeps";
import { EMPTY_READS_TO_CLOSE, followPhoenixTrade } from "@/lib/phoenixFollow";
import { closePhoenixTrade } from "@/lib/phoenixTrade";
import { sideWon } from "@/lib/pm/market";
import { type Position, remembered, remember as rememberPosition } from "@/lib/pm/position";
import { useSettlePending } from "@/lib/pm/useSettlePending";
import type { StoredBet } from "@/lib/predict/store";
import { type BetRead, loadBet, nextPollDelayMs, readBetState, runClaim } from "@/lib/predictRun";
import { type Candle, chartPoints, fetchCandles } from "@/lib/priceHistory";
import { saveLoanReceipt } from "@/lib/receipts";
import { ofLoan } from "@/lib/receiptText";
import { repayPlan } from "@/lib/repayPlan";
import { SendMaybeLanded } from "@/lib/rpcRetry";
import { offerExpired, prepareSale, singleFlight } from "@/lib/sale";
import { useScrollTopOnChange } from "@/lib/scrollTop";
import { closedFacts, venueOf } from "@/lib/shareCard";
import { SIMULATED_TAG } from "@/lib/simulated";
import { fitSwapRepay } from "@/lib/swapRepay";
import { quoteSwap, type SwapQuote, SwapRefused } from "@/lib/tokenSwap";
import {
  closeTrade,
  fetchMarketPrice,
  fillTrade,
  isFilled,
  loadTrade,
  markTrade,
  realBack,
  type SimulatedTrade,
  saveTrade,
} from "@/lib/trade";
import { tradeStepLabels } from "@/lib/tradeSteps";
import { useCardNames } from "@/lib/useCardNames";
import { useKeyedState } from "@/lib/useKeyedState";
import { type CardInfo, fetchCardInfo } from "@/lib/useYours";
import { ActionWait } from "./ActionWait";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { CardData } from "./CardData";
import { CardImage } from "./CardImage";
import { ClosedLoan } from "./ClosedLoan";
import { collectRun } from "./collectRun";
import { PerpLoan } from "./PerpLoan";
import { PhoenixTradePanel } from "./PhoenixTradePanel";
import { PmPosition, type PmRead } from "./PmPosition";
import { PmResult } from "./PmResult";
import { PmWalletPositions } from "./PmWalletPositions";
import { PredictionLoan } from "./PredictionLoan";
import { ClosedReceipt, DoneButton, receiptTail } from "./Receipt";
import { type SaleAsk, SaleConfirm } from "./SaleConfirm";
import { ShareCardButton } from "./ShareCardButton";
import { CardScreenSkeleton } from "./Skeletons";
import { SoldView } from "./SoldView";
import { Stage } from "./Stage";
import { AnyTokenLine, useTokenPay } from "./TokenPaySheet";
import {
  guardWallet,
  RunLeft,
  RunStopped,
  useActionRun,
  watchApproval,
  withConfirmedPayout,
} from "./useActionRun";
import { useLoanReceipt } from "./useReceipt";
import { useWallet } from "./WalletContext";

type Result =
  | { kind: "returned"; headline: string; repaid: bigint; fee: bigint; signature?: string }
  | { kind: "sold"; price: bigint; receive: bigint; signature?: string };

function TradeSteps({ trade }: { trade: SimulatedTrade }) {
  return (
    <div className="steps-trade">
      <p className="receipt-block-head">
        Your trade {trade.simulated ? <span className="sim-tag">{SIMULATED_TAG}</span> : "on Phoenix"}
      </p>
      <ol aria-label="Order status">
        {tradeStepLabels(trade).map((step) => (
          <li
            key={step.key}
            className={step.done ? "done" : ""}
            aria-current={step.current ? "step" : undefined}
          >
            {step.text}
          </li>
        ))}
      </ol>
    </div>
  );
}

const PLACING_READ: BetRead = {
  state: { kind: "placing" },
  canClaim: false,
  announcedContractsMicro: null,
  figures: { entryPriceUsd: null, markPriceUsd: null, valueUsd: null, pnlUsd: null, paysIfRightUsd: null },
};

export function LoanView({ card, opened }: { card: string; opened?: { then?: "repay" | "giveup" } }) {
  const { wallet, fundedTick } = useWallet();
  const [loan, setLoan] = useState<OpenLoan | null>();
  const [info, setInfo] = useState<CardInfo>();
  const nameOf = useCardNames(info ? [{ card, name: info.name }] : []);
  const [trade, setTrade] = useState<SimulatedTrade>();
  const [price, setPrice] = useState<bigint>();
  const emptyReads = useRef(0);
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  const [failed, setFailed] = useState(false);
  const [claimRead, setClaimRead] = useState<bigint>();
  const claimable = claimRead ?? 0n;
  const [collected, setCollected] = useState<bigint>();
  const [collectSignature, setCollectSignature] = useState<string>();
  const [busy, setBusy] = useState<"reclaim" | "settle" | "claim" | undefined>();
  const [pm, setPm] = useState<Position | null>(null);
  const [pmRead, setPmRead] = useState<PmRead>();
  const [bet, setBet] = useState<StoredBet>();
  const [betRead, setBetRead] = useState<BetRead>();
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Result>();
  const [sale, setSale] = useState<SaleAsk>();
  const once = useMemo(() => singleFlight((run: () => Promise<void>) => run()), []);
  const action = useActionRun();
  const [candles, setCandles] = useState<Candle[]>([]);
  const [exit, setExit] = useState<LoanExit>();
  const [exitRead, setExitRead] = useState(false);
  const [ref, setRef] = useState<LoanRef>();
  const borrowReceipt = useLoanReceipt(ref, "borrow", pm?.signature);
  useSettlePending(ref, pm, setPm);
  useEffect(() => {
    if (!ref) return;
    const key = loanKey(`pm-${NETWORK}`, ref);
    const follow = (e: StorageEvent) => {
      if (e.key === key) setPm(remembered(ref));
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, [ref]);

  const viewer = wallet?.address;
  const catchUpsLeft = useRef(opened ? LAGGING_READS : 0);
  const load = useCallback(async () => {
    const cardAddress = address(card);
    const [l, c] = await Promise.all([
      fetchLoanForCard(cardAddress),
      fetchCardInfo(cardAddress, viewer ? address(viewer) : undefined),
    ]);
    if (l?.state !== "drawn" && catchUpsLeft.current > 0) {
      catchUpsLeft.current--;
      throw new NotCaughtUp();
    }
    catchUpsLeft.current = 0;
    setLoan(l ?? null);
    setInfo(c);
    const r = l ? (l.state === "drawn" ? refOf(l) : undefined) : lastLoan(card);
    setRef(r);
    setPm(r ? remembered(r) : null);
    setTrade(r ? loadTrade(r) : undefined);
    setBet(r ? loadBet(r) : undefined);
  }, [card, viewer]);

  const readNow = useRef<() => void>(() => undefined);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      clearTimeout(timer);
      load().then(
        () => {
          if (!stopped) setFailed(false);
        },
        (error: unknown) => {
          if (stopped) return;
          if (!(error instanceof NotCaughtUp)) setFailed(true);
          timer = setTimeout(() => attempt(n + 1), error instanceof NotCaughtUp ? 1500 : loanReadRetryMs(n));
        },
      );
    };
    readNow.current = () => attempt(0);
    attempt(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [load]);

  const exitStandard =
    loan && loan.player === viewer && loan.standard !== "unsupported" ? loan.standard : undefined;
  useEffect(() => {
    if (!exitStandard) return;
    const warm = () => void warmExit(address(card), exitStandard);
    warm();
    const id = setInterval(warm, KEEP_EXIT_READS_MS);
    return () => clearInterval(id);
  }, [card, exitStandard]);

  useEffect(() => {
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 1000);
    return () => clearInterval(id);
  }, []);

  const hasBet = bet !== undefined;
  useEffect(() => {
    if (!hasBet || !ref) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const stored = loadBet(ref);
      if (!stored) return;
      const read = await readBetState(stored);
      if (cancelled) return;
      setBetRead(read);
      const wait = nextPollDelayMs(read.state);
      if (wait !== null) timer = setTimeout(tick, wait);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [hasBet, ref]);

  const openDeadline = loan && loan.state === "drawn" ? loan.deadline : undefined;
  useEffect(() => {
    if (openDeadline === undefined) return;
    return watchLoan({
      read: async () => (await fetchLoanForCard(address(card))) ?? null,
      onClosed: () => {
        setExitRead(false);
        void fetchCardInfo(address(card), viewer ? address(viewer) : undefined)
          .then((fresh) => setInfo(fresh))
          .catch(() => {})
          .finally(() => {
            setError(undefined);
            setLoan(null);
          });
      },
      deadline: openDeadline,
      nowSeconds: () => BigInt(Math.floor(Date.now() / 1000)),
    });
  }, [openDeadline, card, viewer]);

  const filledAt = trade?.filledAt;
  const market = trade?.market ?? DEFAULT_MARKET;
  const tradeOpen = trade !== undefined && trade.status !== "closed" && isFilled(trade);
  useEffect(() => {
    if (!tradeOpen || filledAt === undefined) return;
    let cancelled = false;
    const read = async () => {
      const read = await fetchCandles(market, Math.floor(filledAt / 1000), Math.floor(Date.now() / 1000));
      if (!cancelled) setCandles(read);
    };
    void read();
    const id = setInterval(read, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [tradeOpen, filledAt, market]);

  useEffect(() => {
    if (loan !== null) return;
    let cancelled = false;
    fetchLastExit(address(card), wallet?.address)
      .then((found) => {
        if (cancelled) return;
        const record =
          wallet && info
            ? saleRecordFromExit({
                exit: found,
                card,
                name: info.name,
                imageUrl: info.imageUrl,
                existing: soldRecord(browserStore(), wallet.address, card),
                at: Date.now(),
              })
            : undefined;
        if (wallet && record) recordSold(browserStore(), wallet.address, record);
        setExit(found);
        setExitRead(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [loan, card, wallet, info]);

  useEffect(() => {
    if (!trade || trade.status === "closed") return;
    let cancelled = false;
    const tick = async () => {
      try {
        if (!trade.simulated) {
          const owner = trade.phoenix?.owner;
          if (!owner) return;
          const [p, state] = await Promise.all([
            fetchPhoenixMarkPrice(trade.market),
            fetchPhoenixTraderState(owner),
          ]);
          const fill =
            emptyReads.current >= EMPTY_READS_TO_CLOSE - 1
              ? phoenixLastFill(
                  await fetchPhoenixFills(owner, trade.market).catch(() => undefined),
                  trade.market,
                )
              : undefined;
          if (cancelled) return;
          setPrice(p);
          const followed = followPhoenixTrade(trade, state, p, Date.now(), emptyReads.current, fill);
          emptyReads.current = followed.emptyReads;
          if (JSON.stringify(followed.trade, big) !== JSON.stringify(trade, big)) {
            saveTrade(followed.trade);
            setTrade(followed.trade);
          }
          return;
        }
        const p = await fetchMarketPrice(trade.market);
        if (cancelled) return;
        setPrice(p);
        if (trade.status === "requested") {
          const filled = fillTrade(trade, p, Date.now());
          saveTrade(filled);
          setTrade(filled);
        }
      } catch {}
    };
    void tick();
    const id = setInterval(tick, 10_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [trade]);

  useEffect(() => {
    if (loan !== null || !trade || !trade.simulated || trade.status === "closed" || !isFilled(trade)) return;
    let cancelled = false;
    fetchMarketPrice(trade.market).then(
      (p) => {
        if (cancelled) return;
        const closed = closeTrade(trade, p, Date.now());
        saveTrade(closed);
        setTrade(closed);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [loan, trade]);

  const refreshClaim = useCallback(async () => {
    if (!wallet) return setClaimRead(undefined);
    try {
      setClaimRead(await readClaimBalance(wallet.address));
    } catch {
      setClaimRead(undefined);
    }
  }, [wallet]);
  useEffect(() => {
    void refreshClaim();
  }, [refreshClaim]);
  useEffect(() => {
    if (loan === null) void refreshClaim();
  }, [loan, refreshClaim]);

  const isPlayer = wallet !== undefined && loan?.player === wallet.address;

  const holder = isPlayer ? wallet?.address : undefined;
  const [usdcHeld, setUsdcHeld] = useKeyedState<string | undefined, bigint>(holder);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a confirmed transaction (fundedTick) reads the balance again
  useEffect(() => {
    if (NETWORK !== "mainnet" || !holder) return;
    let current = true;
    void usdcBalance(holder).then(
      (amount) => current && setUsdcHeld(amount),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [holder, fundedTick, setUsdcHeld]);
  const back = trade ? realBack(trade) : undefined;
  const mark =
    trade && back !== undefined
      ? { pnl: back - trade.collateral, value: back, liquidationPrice: undefined }
      : trade && isFilled(trade)
        ? {
            ...markTrade(
              trade,
              trade.status === "closed" && trade.exitPrice ? trade.exitPrice : (price ?? trade.entryPrice),
            ),
            liquidationPrice: shownLiquidation(trade),
          }
        : undefined;

  const closeSimulated = () => {
    if (!trade?.simulated || !isFilled(trade)) return trade;
    const closed = closeTrade(trade, price ?? trade.entryPrice, Date.now());
    saveTrade(closed);
    setTrade(closed);
    return closed;
  };

  const [balance, setBalance] = useState<bigint>();
  const tradeOwner = trade && !trade.simulated ? trade.phoenix?.owner : undefined;
  const ownsTrade = tradeOwner !== undefined && tradeOwner === viewer;
  const tradeEnded = trade?.status === "closed";
  const readBalance = useCallback(() => {
    if (!ownsTrade || !tradeEnded || !viewer) return;
    usdcBalance(address(viewer)).then(setBalance, () => setBalance(undefined));
  }, [ownsTrade, tradeEnded, viewer]);
  useEffect(readBalance, [readBalance]);

  const runClose = () => {
    if (!wallet || !trade || !ref || action.wait || trade.simulated || !ownsTrade) return;
    const left = trade.phoenix?.left === undefined ? undefined : BigInt(trade.phoenix.left);
    const expected = left ?? trade.collateral + (mark?.pnl ?? 0n);
    void action.begin({
      run: "close",
      amount: formatUsdc(expected > 0n ? expected : 0n),
      walletName: wallet.name,
      describe: (e) =>
        e instanceof CloseOutcome ? e.message : (sendAndConfirmFailure(e) ?? describeError(e)),
      work: async (report) => {
        const current = loadTrade(ref) ?? trade;
        if (current.status === "closed") report.step(1);
        const outcome = await closePhoenixTrade(
          current,
          phoenixCloseDeps(guardWallet(wallet, report), {
            save: (t) => {
              saveTrade(t);
              if (report.current()) setTrade(t);
            },
            step: report.step,
            amount: report.amount,
          }),
        );
        if (!outcome.ok)
          throw outcome.maybe ? new CloseMaybeLanded(outcome.message) : new CloseOutcome(outcome.message);
      },
      finish: () => {
        const saved = loadTrade(ref);
        if (saved) setTrade(saved);
        readBalance();
      },
      back: () => {
        const saved = loadTrade(ref);
        if (saved) setTrade(saved);
      },
    });
  };
  const phoenixPanel = (owed?: bigint) =>
    trade && !trade.simulated ? (
      <PhoenixTradePanel
        trade={trade}
        owed={owed}
        balance={balance}
        canAct={ownsTrade}
        busy={busy !== undefined || !!action.wait}
        onAct={runClose}
      />
    ) : undefined;

  const closedMeanwhile = async (): Promise<boolean> => {
    try {
      if ((await fetchLoanForCard(address(card))) !== undefined) return false;
    } catch {
      return false;
    }
    setError(undefined);
    setLoan(null);
    return true;
  };

  const afterFailure = async (e: unknown, closed?: () => void): Promise<unknown> => {
    if (e instanceof RunLeft || e instanceof RunStopped) return e;
    if (!(await closedMeanwhile())) return e;
    closed?.();
    return e instanceof SendMaybeLanded ? e : new RunStopped(LOAN_CLOSED);
  };

  const runRepay = (winnings?: bigint, swap?: SwapQuote) => {
    if (!wallet || !loan || action.wait) return;
    const owed = loan.principal + loan.fee;
    const bet = winnings !== undefined && pm && ref ? { position: pm, ref, winnings } : undefined;
    let result: Result | undefined;
    void action.begin({
      run: "repay",
      amount: formatOwed(owed),
      walletName: wallet.name,
      describe: (e) => sendAndConfirmFailure(e) ?? describeError(e),
      onLeave: () => setBusy(undefined),
      work: async (report) => {
        setBusy("reclaim");
        setError(undefined);
        try {
          const balance = await usdcBalance(wallet.address);
          if (balance + (bet?.winnings ?? 0n) + (swap?.receiveMin ?? 0n) < owed) {
            throw new Error(
              bet
                ? `You need ${formatOwed(owed - bet.winnings)} of USDC in this wallet besides the winnings to take the Card back. Or sell the Card: the winnings stay yours to take once its Loan is closed.`
                : `You need ${formatOwed(owed)} of USDC in this wallet to take the Card back.`,
            );
          }
          let signature: string;
          if (bet) {
            const [{ readPmMarket }, { collectAndRepay }] = await Promise.all([
              import("@/lib/pm/bundle"),
              import("@/lib/pm/winExit"),
            ]);
            const market = await readPmMarket(bet.position.market);
            signature = await collectAndRepay(watchApproval(wallet, report), loan, {
              market,
              shown: bet.winnings,
            });
            rememberPosition(bet.ref, { ...bet.position, claim: signature });
          } else if (swap) {
            signature = await repayWithSwap(watchApproval(wallet, report), loan, swap);
          } else {
            signature = await reclaimWithDebt(watchApproval(wallet, report), loan);
          }
          report.step(1);
          saveLoanReceipt(refOf(loan), "repay", signature);
          closeSimulated();
          result = { kind: "returned", signature, headline: "Card returned", repaid: owed, fee: loan.fee };
        } catch (e) {
          throw await afterFailure(e);
        } finally {
          if (report.current()) setBusy(undefined);
        }
      },
      finish: () => {
        setResult(result);
        setLoan(null);
      },
    });
  };
  const tokenPay = useTokenPay({
    purpose: "loan",
    wallet,
    quote: async (input) => {
      if (!wallet || !loan) throw new SwapRefused(LOAN_CLOSED);
      const fitted = await fitSwapRepay({
        quote: (maxAccounts) => quoteSwap({ ...input, maxAccounts }),
        build: (quote) => swapRepayBytes(loan, wallet.address, quote),
      });
      return fitted.quote;
    },
    confirm: (quote) => runRepay(undefined, quote),
  });
  const owedNow = loan ? loan.principal + loan.fee : undefined;
  const plan =
    owedNow === undefined
      ? "usdc"
      : repayPlan({ owed: owedNow, balance: usdcHeld, swaps: NETWORK === "mainnet" });
  const repayNote =
    plan === "token" && usdcHeld !== undefined && isPlayer ? <AnyTokenLine held={usdcHeld} /> : undefined;
  const repay = () => (plan === "token" && owedNow !== undefined ? tokenPay.show(owedNow) : runRepay());

  const openSale = async () => {
    if (!wallet || !loan || busy !== undefined) return;
    setError(undefined);
    setSale({ phase: "quoting" });
    try {
      const offer = await prepareSale(loan);
      setSale((s) => (s?.phase === "quoting" ? { phase: "ready", offer } : s));
    } catch (e) {
      if (await closedMeanwhile()) return setSale(undefined);
      setSale((s) => (s ? { phase: "failed", message: describeError(e) } : s));
    }
  };

  const confirmSale = () => {
    if (sale?.phase !== "ready" || !wallet || !loan || action.wait) return;
    const shown = sale.offer;
    const player = wallet;
    const open = loan;
    let finishing: (() => void) | undefined;
    void action.begin({
      run: "giveup",
      amount: formatUsdc(shown.split.received),
      walletName: player.name,
      describe: (e) => sendAndConfirmFailure(e) ?? describeError(e),
      onLeave: () => setBusy(undefined),
      work: withConfirmedPayout(
        async (report) => {
          setBusy("settle");
          setError(undefined);
          try {
            let offer = shown;
            if (offerExpired(offer, Math.floor(Date.now() / 1000))) {
              const fresh = await prepareSale(open);
              if (fresh.split.price !== offer.split.price) {
                setSale({ phase: "ready", offer: fresh, changed: true });
                throw new RunStopped(
                  "The price changed while you were reading. Back shows the figures now; nothing was sold.",
                );
              }
              offer = fresh;
            }
            const { signature } = await playerSettle(watchApproval(player, report), open, offer.quote);
            saveLoanReceipt(refOf(open), "giveup", signature);
            recordSold(browserStore(), player.address, {
              card,
              name: info?.name ?? "Your Card",
              imageUrl: info?.imageUrl,
              price: offer.split.price.toString(),
              at: Date.now(),
              signature,
            });
            closeSimulated();
            return signature;
          } catch (e) {
            throw await afterFailure(e, () => setSale(undefined));
          } finally {
            if (report.current()) setBusy(undefined);
          }
        },
        async (signature, report) => {
          const event = await fetchExitOf(signature);
          if (event?.kind !== "settled") return false;
          report.step(2);
          report.amount(formatUsdc(event.toPlayer));
          recordSold(browserStore(), player.address, {
            card,
            name: info?.name ?? "Your Card",
            imageUrl: info?.imageUrl,
            refund: event.toPlayer.toString(),
            price: event.price.toString(),
            at: Date.now(),
            signature,
          });
          finishing = () => {
            setSale(undefined);
            setResult({ kind: "sold", signature, price: event.price, receive: event.toPlayer });
            setLoan(null);
          };
          return true;
        },
      ),
      finish: () => finishing?.(),
    });
  };

  const claimWinnings = () => once(claimNow);
  const claimNow = async () => {
    if (!wallet || !bet || !betRead) return;
    setBusy("claim");
    setError(undefined);
    const out = await runClaim({ wallet, stored: bet, state: betRead.state, onProgress: () => undefined });
    if (!out.ok) setError(out.message);
    const stored = ref ? loadBet(ref) : undefined;
    if (stored) setBetRead(await readBetState(stored));
    setBusy(undefined);
  };

  const collect = () => {
    if (!wallet || action.wait) return;
    void action.begin(
      collectRun(wallet, claimable, ({ amount, signature }) => {
        setClaimRead(0n);
        setCollectSignature(signature);
        setCollected(amount);
        void refreshClaim();
      }),
    );
  };

  const [then, setThen] = useState(
    () =>
      opened?.then ??
      (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("then")),
  );
  const thenRan = useRef(false);
  const runThen = useEffectEvent((chosen: string) => {
    if (busy !== undefined) return;
    thenRan.current = true;
    window.history.replaceState(window.history.state, "", window.location.pathname);
    if (chosen === "repay") void repay();
    if (chosen === "giveup") void openSale();
  });
  useEffect(() => {
    if (thenRan.current || !then || loan?.state !== "drawn" || !isPlayer) return;
    runThen(then);
  }, [then, loan, isPlayer]);

  useScrollTopOnChange(
    loan === undefined || !info ? undefined : `${result?.kind ?? ""}:${loan === null ? "closed" : "open"}`,
  );

  if (failed && loan === undefined) {
    const readThen = (choice: "repay" | "giveup") => {
      thenRan.current = false;
      setThen(choice);
      readNow.current();
    };
    return (
      <LoanUnread
        canAct={wallet !== undefined}
        pending={then === "repay" || then === "giveup" ? then : undefined}
        onRetry={() => readNow.current()}
        onRepay={() => readThen("repay")}
        onGiveUp={() => readThen("giveup")}
      />
    );
  }
  if (loan === undefined || !info) {
    return <CardScreenSkeleton label="Opening your Card" />;
  }

  const art = (badge: React.ReactNode) => (
    <Stage back badge={badge}>
      <CardImage card={card} url={info.imageUrl} name={info.name} />
    </Stage>
  );

  const loanOpen = loan?.state === "drawn";
  const pmState = !pm ? undefined : pm.pending ? "pending" : "position";
  const pmPanel =
    pm && ref && pmState === "position" ? (
      <PmPosition position={pm} loan={ref} onRead={setPmRead} payoutHere={!loanOpen} />
    ) : undefined;
  const heldWin = pm && pmRead !== undefined && sideWon(pm.side, pmRead.winner) && pmRead.amount > 0;
  const pmResult =
    pm && pmState === "position" && (pm.signature || heldWin) && loan && loanOpen && pmRead ? (
      <PmResult
        side={pm.side}
        winner={pmRead.winner}
        winnings={BigInt(pmRead.amount)}
        owed={loan.principal + loan.fee}
        isPlayer={isPlayer}
        busy={busy !== undefined || !!action.wait}
        onTake={() => runRepay(BigInt(pmRead.amount))}
        onSell={openSale}
      />
    ) : undefined;
  const pmChecking =
    pmState === "pending" ? (
      <section className="pm-result" aria-labelledby="pm-checking-title" aria-live="polite">
        <h2 id="pm-checking-title" className="pm-result-title">
          Checking your bet
        </h2>
        <p className="pm-result-text">
          We are reading from Solana whether your bet went through. Nothing can be done with it until we know.
        </p>
      </section>
    ) : undefined;
  const pmTail = pmPanel ? { section: pmPanel } : undefined;
  const resultTail = pmTail ?? receiptTail({ trade, bet, read: betRead });
  const closedTrade = ofLoan(trade, exit);
  const closedBet = ofLoan(bet, exit);
  const closedTail = pmTail ?? receiptTail({ trade: closedTrade, bet: closedBet, read: betRead });
  const devnet = NETWORK === "devnet";
  const resultVenue = pm ? undefined : venueOf({ trade, bet, read: betRead, devnet });
  const closedVenue = pm ? undefined : venueOf({ trade: closedTrade, bet: closedBet, read: betRead, devnet });
  if (result?.kind === "sold") {
    return (
      <SoldView
        card={card}
        name={info.name}
        imageUrl={info.imageUrl}
        price={result.price}
        received={result.receive}
        receipt={result.signature ? { signature: result.signature, network: NETWORK } : undefined}
        tail={resultTail}
        how="You gave up the Card"
        done="/"
        share={
          <ShareCardButton
            card={card}
            imageUrl={info.imageUrl}
            facts={closedFacts({
              cardName: info.name,
              principal: trade?.collateral,
              end: { kind: "sold", price: result.price, received: result.receive },
              venue: resultVenue,
              devnet,
            })}
          />
        }
      />
    );
  }
  if (result) {
    return (
      <ClosedReceipt
        card={card}
        name={info.name}
        imageUrl={info.imageUrl}
        title={result.headline}
        rows={[
          { label: "You repaid", value: formatOwed(result.repaid) },
          { label: "Borrow fee", value: formatOwed(result.fee) },
        ]}
        signature={result.signature}
        network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
        what="repayment"
        tail={resultTail}
        actions={
          <>
            <DoneButton href="/" />
            <ShareCardButton
              card={card}
              imageUrl={info.imageUrl}
              facts={closedFacts({
                cardName: info.name,
                principal: result.repaid - result.fee,
                end: { kind: "repaid", repaid: result.repaid },
                venue: resultVenue,
                devnet,
              })}
            />
          </>
        }
      />
    );
  }

  const actionLayer = (
    <ActionWait action={action} card={{ address: card, imageUrl: info.imageUrl, name: info.name }} />
  );
  if (loan === null) {
    return (
      <>
        {actionLayer}
        <ClosedLoan
          card={card}
          name={info.name}
          imageUrl={info.imageUrl}
          mine={wallet !== undefined && info.owner === wallet.address}
          principal={closedTrade?.collateral}
          hadTrade={!!pm || trade !== undefined || bet !== undefined}
          exit={exit}
          exitRead={exitRead}
          steps={closedTail}
          venue={closedVenue}
          error={error}
          claimable={claimable}
          claimLeft={claimRead}
          collected={collected}
          collectSignature={collectSignature}
          busy={busy !== undefined || !!action.wait}
          onCollect={collect}
          trade={phoenixPanel()}
        />
      </>
    );
  }

  const drawn = loan.state === "drawn";
  if (!drawn) {
    return (
      <main className="screen">
        {art(<Badge label="Buyback Price" amount={formatUsdc(loan.floor)} />)}
        <div className="below center">
          <h1 className="title">Card deposited</h1>
          <p className="subtitle">
            {nameOf(card, info.name)}. Nothing is owed. Go home to continue or take it back.
          </p>
        </div>
        <div className="actions">
          <Button variant="primary" href="/">
            Home
          </Button>
        </div>
      </main>
    );
  }

  const points =
    trade && isFilled(trade) && trade.filledAt !== undefined
      ? chartPoints(
          candles,
          { time: Math.floor(trade.filledAt / 1000), price: trade.entryPrice },
          { time: Math.floor(Date.now() / 1000), price: price ?? trade.entryPrice },
        )
      : [];
  const saleDialog = (
    <>
      {actionLayer}
      {tokenPay.sheet}
      <SaleConfirm
        ask={action.wait ? undefined : sale}
        selling={busy === "settle"}
        onConfirm={confirmSale}
        onBack={() => setSale(undefined)}
      />
    </>
  );
  if (bet && !trade) {
    return (
      <>
        <PredictionLoan
          name={info.name}
          imageUrl={info.imageUrl}
          loan={loan}
          bet={bet}
          read={betRead ?? PLACING_READ}
          receipt={borrowReceipt}
          now={now}
          isPlayer={isPlayer}
          busy={busy}
          error={error}
          facts={<CardData card={card} />}
          onClaim={claimWinnings}
          onReclaim={repay}
          repayNote={repayNote}
          onGiveUp={openSale}
        />
        {saleDialog}
      </>
    );
  }
  return (
    <>
      <PerpLoan
        name={info.name}
        imageUrl={info.imageUrl}
        loan={loan}
        trade={trade}
        receipt={borrowReceipt}
        position={
          (pm ? (
            <>
              {pmChecking}
              {pmResult}
              {pmPanel}
            </>
          ) : undefined) ??
          (!trade && isPlayer && viewer ? (
            <section aria-label="Wallet positions">
              <p>
                This browser has no trade receipt for this Loan. Any positions below belong to your wallet.
              </p>
              <PmWalletPositions owner={viewer} payoutHere={false} />
            </section>
          ) : undefined)
        }
        mark={mark}
        price={price}
        now={now}
        points={points}
        isPlayer={isPlayer}
        busy={busy}
        error={error}
        steps={trade ? <TradeSteps trade={trade} /> : undefined}
        phoenix={phoenixPanel(loan.principal + loan.fee)}
        facts={<CardData card={card} />}
        onReclaim={repay}
        repayNote={repayNote}
        onGiveUp={openSale}
      />
      {saleDialog}
    </>
  );
}

class CloseOutcome extends Error {}

class CloseMaybeLanded extends SendMaybeLanded {
  constructor(message: string) {
    super();
    this.message = message;
  }
}

const LOAN_CLOSED = "This Loan has just closed. Back shows what happened.";

const LAGGING_READS = 8;

class NotCaughtUp extends Error {
  constructor() {
    super("the chain has not caught up with the Loan yet");
  }
}

export function loanReadRetryMs(failures: number): number {
  return Math.min(15_000, 2000 * 2 ** failures);
}

export function LoanUnread({
  canAct,
  pending,
  onRetry,
  onRepay,
  onGiveUp,
}: {
  canAct: boolean;
  pending?: "repay" | "giveup";
  onRetry: () => void;
  onRepay: () => void;
  onGiveUp: () => void;
}) {
  return (
    <main className="screen">
      <h1 className="title">Could not read the Loan</h1>
      <p className="subtitle">The Solana network did not answer. We keep asking.</p>
      <div className="actions">
        {canAct ? (
          <>
            <Button
              variant="primary"
              disabled={pending !== undefined}
              onClick={onRepay}
              pending={pending === "repay"}
            >
              {pending === "repay" ? "Reading the Loan" : "Repay"}
            </Button>
            <Button
              variant="destructive"
              disabled={pending !== undefined}
              onClick={onGiveUp}
              pending={pending === "giveup"}
            >
              {pending === "giveup" ? "Reading the Loan" : "Sell Card to repay"}
            </Button>
          </>
        ) : null}
        <Button size="compact" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </main>
  );
}

const big = (_key: string, value: unknown) => (typeof value === "bigint" ? value.toString() : value);
