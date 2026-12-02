"use client";

import { address } from "@solana/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usdcBalance } from "@/lib/chain";
import { readClaimBalance } from "@/lib/claim";
import { NETWORK } from "@/lib/config";
import { sendAndConfirmFailure } from "@/lib/errors";
import { fetchExitOf, fetchLastExit, type LoanExit } from "@/lib/exit";
import { playerSettle, reclaimWithDebt, repayWithSwap, swapRepayBytes } from "@/lib/exits";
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

/** The three separate states of the simulated order, with its prices, under a head that says the trade is simulated. */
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

/** Until the first read of a bet comes back, the Card says it is being placed. */
const PLACING_READ: BetRead = {
  state: { kind: "placing" },
  canClaim: false,
  announcedContractsMicro: null,
  figures: { entryPriceUsd: null, markPriceUsd: null, valueUsd: null, pnlUsd: null, paysIfRightUsd: null },
};

/**
 * The Loan for one Card, read from the chain: the live Card while it is drawn, the result of an exit, or what a Player
 * finds when someone else settled while they were away.
 */
export function LoanView({
  card,
  opened,
}: {
  card: string;
  /** The Loan has just paid out on this screen (and the exit chosen on the wait, if any): it is open, whatever a lagging read says. */
  opened?: { then?: "repay" | "giveup" };
}) {
  const { wallet, fundedTick } = useWallet();
  const [loan, setLoan] = useState<OpenLoan | null>();
  const [info, setInfo] = useState<CardInfo>();
  const nameOf = useCardNames(info ? [{ card, name: info.name }] : []);
  const [trade, setTrade] = useState<SimulatedTrade>();
  const [price, setPrice] = useState<bigint>();
  /** Empty Phoenix reads in a row for a real trade: it reads as closed only after several. */
  const emptyReads = useRef(0);
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  const [failed, setFailed] = useState(false);
  /** What the Claim account holds for this Player, or undefined until it has been read (a failed read leaves it unknown). */
  const [claimRead, setClaimRead] = useState<bigint>();
  const claimable = claimRead ?? 0n;
  /** What the Player just collected, kept to say so once the button has gone. */
  const [collected, setCollected] = useState<bigint>();
  const [collectSignature, setCollectSignature] = useState<string>();
  const [busy, setBusy] = useState<"reclaim" | "settle" | "claim" | undefined>();
  const [pm, setPm] = useState<Position | null>(null);
  /** The bet's market as its panel last read it: the result, and the winning tokens in the wallet. */
  const [pmRead, setPmRead] = useState<PmRead>();
  const [bet, setBet] = useState<StoredBet>();
  const [betRead, setBetRead] = useState<BetRead>();
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Result>();
  /** The question before a Card is given up: Collector Crypt's price, the Loan it repays and what is left. */
  const [sale, setSale] = useState<SaleAsk>();
  /** One action at a time: a second tap while a transaction is on its way sends nothing. */
  const once = useMemo(() => singleFlight((run: () => Promise<void>) => run()), []);
  const action = useActionRun();
  const [candles, setCandles] = useState<Candle[]>([]);
  const [exit, setExit] = useState<LoanExit>();
  const [exitRead, setExitRead] = useState(false);
  /** The Loan this screen is about: the open one, or once it has closed, the Card's last Loan this browser remembers. */
  const [ref, setRef] = useState<LoanRef>();
  // read again once a lost borrow and bet settles: its receipt is saved then
  const borrowReceipt = useLoanReceipt(ref, "borrow", pm?.signature);
  // a bet whose answer was lost is settled from the chain, asked again until it is, before anything is offered for it
  useSettlePending(ref, pm, setPm);
  // another tab may settle or take the bet: this screen follows what it keeps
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
  // A Loan that just paid out is open: a read that does not find it drawn is a node that has not caught up, asked again
  // (a few times) rather than shown as a closed Loan.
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
    // Trades and bets are remembered per Loan: a Card that backed an earlier Loan must not show that Loan's trade.
    const r = l ? (l.state === "drawn" ? refOf(l) : undefined) : lastLoan(card);
    setRef(r);
    setPm(r ? remembered(r) : null);
    setTrade(r ? loadTrade(r) : undefined);
    setBet(r ? loadBet(r) : undefined);
  }, [card, viewer]);

  // A read the network turns away is asked again behind the screen until it lands: the Loan keeps running meanwhile, so its
  // exits must come back without a reload. `readNow` asks at once (Try again, or Repay pressed while the read failed).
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
          // a node catching up with a Loan that just paid out keeps the skeleton; anything else says the read failed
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

  useEffect(() => {
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 1000);
    return () => clearInterval(id);
  }, []);

  // The bet, if the Player placed one: read now and again as often as its state needs, until nothing more can change.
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

  // While a Loan is open, read it again: the Bot may sell the Card at the Deadline while the screen is up, and then the
  // screen must show the sale, not a debt it can no longer repay.
  const openDeadline = loan && loan.state === "drawn" ? loan.deadline : undefined;
  useEffect(() => {
    if (openDeadline === undefined) return;
    return watchLoan({
      read: async () => (await fetchLoanForCard(address(card))) ?? null,
      onClosed: () => {
        // The owner read taken while the Loan was open names the escrow: read the Card again before saying where it went.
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

  // The market's price since the position's entry, from Coinbase's candles; read again each minute while the trade is open.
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

  // The Loan is gone: how it ended is in the chain's own event, not in what this browser remembers.
  useEffect(() => {
    if (loan !== null) return;
    let cancelled = false;
    fetchLastExit(address(card), wallet?.address)
      .then((found) => {
        if (cancelled) return;
        // A sale the Bot made while this screen was open (or before it was opened) is kept in Your Cards too, with its link.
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

  // The live price: read every ten seconds while a trade is open; fills a trade that was only requested.
  useEffect(() => {
    if (!trade || trade.status === "closed") return;
    let cancelled = false;
    const tick = async () => {
      try {
        if (!trade.simulated) {
          // A real trade follows Phoenix: its price, its liquidation, and a close made on Phoenix.
          const owner = trade.phoenix?.owner;
          if (!owner) return;
          const [p, state] = await Promise.all([
            fetchPhoenixMarkPrice(trade.market),
            fetchPhoenixTraderState(owner),
          ]);
          // The read that would end the trade also asks Phoenix's history how it ended: closed, or liquidated.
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
      } catch {
        // keep the last price
      }
    };
    void tick();
    const id = setInterval(tick, 10_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [trade]);

  // The Loan is gone but the simulated order is still open: someone else sold the Card, so the order closes now. A real
  // Phoenix trade stays open on Phoenix whatever happens to the Loan; the tick above follows it.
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
  // The Loan just closed (the Bot sold the Card): the Player's share is in Collect now.
  useEffect(() => {
    if (loan === null) void refreshClaim();
  }, [loan, refreshClaim]);

  const isPlayer = wallet !== undefined && loan?.player === wallet.address;

  // Ticket 113: the Player's USDC, read for the line under Repay and to know whether Repay opens the token sheet. Mainnet only.
  const [usdcHeld, setUsdcHeld] = useState<bigint>();
  const holder = isPlayer ? wallet?.address : undefined;
  // Another wallet's figure is never shown; a confirmed transaction (fundedTick) reads it again, keeping the old one meanwhile so
  // a tap in between does not fall back to "you need USDC".
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new holder clears the figure
  useEffect(() => setUsdcHeld(undefined), [holder]);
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
  }, [holder, fundedTick]);
  // A closed real trade's result is what it gave back, fees and all; anything else is marked at a price.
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

  // A practice trade ends with its Loan. A real Phoenix trade does not: it stays open on Phoenix, and the Card follows it.
  const closeSimulated = () => {
    if (!trade?.simulated || !isFilled(trade)) return trade;
    const closed = closeTrade(trade, price ?? trade.entryPrice, Date.now());
    saveTrade(closed);
    setTrade(closed);
    return closed;
  };

  // A real trade that has ended: the wallet's USDC, to say how much Repay still needs.
  const [balance, setBalance] = useState<bigint>();
  const tradeOwner = trade && !trade.simulated ? trade.phoenix?.owner : undefined;
  const ownsTrade = tradeOwner !== undefined && tradeOwner === viewer;
  const tradeEnded = trade?.status === "closed";
  const readBalance = useCallback(() => {
    if (!ownsTrade || !tradeEnded || !viewer) return;
    usdcBalance(address(viewer)).then(setBalance, () => setBalance(undefined));
  }, [ownsTrade, tradeEnded, viewer]);
  useEffect(readBalance, [readBalance]);

  /**
   * Close trade (ticket 69), on the same wait as Repay: the close, then the withdraw of its USDC. A trade already closed (here,
   * on Phoenix, or by a liquidation) only has its USDC moved. Each step is saved as it lands, so Try again resumes.
   */
  const runClose = () => {
    if (!wallet || !trade || !ref || action.wait || trade.simulated || !ownsTrade) return;
    const left = trade.phoenix?.left === undefined ? undefined : BigInt(trade.phoenix.left);
    // Until the chain says what came back: what is left on Phoenix, or the collateral and the trade's profit or loss.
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

  /** After a failed Repay or Give up: when the Loan has just closed (the Bot sold the Card), show that instead of an error. */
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

  /**
   * What a failed Repay or Give up tells the Player: when the Loan has closed meanwhile the screen under the wait shows that. After
   * a send whose answer was lost the closing may be this very transaction, so the wait never says it failed: the error stays the
   * one that says it cannot tell. A run the Player left, or stopped, is not looked into.
   */
  const afterFailure = async (e: unknown, closed?: () => void): Promise<unknown> => {
    if (e instanceof RunLeft || e instanceof RunStopped) return e;
    if (!(await closedMeanwhile())) return e;
    closed?.();
    return e instanceof SendMaybeLanded ? e : new RunStopped(LOAN_CLOSED);
  };

  /**
   * Repay: the same wait as Borrow. The result is read from the chain before the receipt takes over. With `winnings` (ticket 46)
   * the bet's winnings are collected in the same approval, first, and pay what they can of the debt.
   */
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
            // Ticket 113: the swap into USDC and the Repay as one transaction, one approval.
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
  // Short of the debt on mainnet: the sheet fits a swap of a token the wallet holds in front of the Repay (ticket 113).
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
  /** Repay alone, for buttons: it takes no argument, so a click's event can never be read as winnings. */
  const repay = () => (plan === "token" && owedNow !== undefined ? tokenPay.show(owedNow) : runRepay());

  /**
   * Give up the Card, first step: nothing is sold. Collector Crypt is asked what it pays now and the Player is shown that
   * price, the Loan it repays and what is left, with a last button that names the amount.
   */
  const openSale = async () => {
    if (!wallet || !loan || busy !== undefined) return;
    setError(undefined);
    setSale({ phase: "quoting" });
    try {
      const offer = await prepareSale(loan);
      // Back was pressed while the price was asked for: the answer opens nothing.
      setSale((s) => (s?.phase === "quoting" ? { phase: "ready", offer } : s));
    } catch (e) {
      if (await closedMeanwhile()) return setSale(undefined);
      setSale((s) => (s ? { phase: "failed", message: describeError(e) } : s));
    }
  };

  /** Give up the Card, last step: the sale at the Quote the Player was shown, on the same wait as Borrow. */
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
              // The Quote ran out while the Player read it. A new one at the same price is the same sale; another price is put
              // to them again instead of being sold at.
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

  /** Collect: the same wait as Borrow. The amount is what the chain says moved. */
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

  // Arriving from the wait's failure with Repay or Give up the Card chosen there (`?then=`): the choice runs once the Loan is
  // read, as if pressed here, and the address loses the parameter so a reload does not run it again.
  const [then, setThen] = useState(
    () =>
      opened?.then ??
      (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("then")),
  );
  const thenRan = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once, when the Loan is read
  useEffect(() => {
    if (thenRan.current || !then || loan?.state !== "drawn" || !isPlayer || busy !== undefined) return;
    thenRan.current = true;
    window.history.replaceState(window.history.state, "", window.location.pathname);
    if (then === "repay") void repay();
    // Give up chosen on the screen before: it opens the question with the sale's figures, and sells nothing by itself.
    if (then === "giveup") void openSale();
  }, [then, loan, isPlayer]);

  // The screen changes kind when the Loan closes or a result replaces the live Card: it opens at the top, not where the last one was scrolled.
  useScrollTopOnChange(
    loan === undefined || !info ? undefined : `${result?.kind ?? ""}:${loan === null ? "closed" : "open"}`,
  );

  if (failed && loan === undefined) {
    // Repay and Give up stay in reach: pressed now, the Loan is read again and the choice runs as soon as it is.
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
  // The bet's states each have their own panel: pending (being checked) and a position (placed, or an older record whose swap
  // was never confirmed).
  const pmState = !pm ? undefined : pm.pending ? "pending" : "position";
  const pmPanel =
    pm && ref && pmState === "position" ? (
      <PmPosition position={pm} loan={ref} onRead={setPmRead} payoutHere={!loanOpen} />
    ) : undefined;
  // A result is offered for a swap the chain confirmed for this Loan; for an older record without one, only a win the wallet
  // actually holds, since its take is the wallet's anyway.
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
  // A prediction position is read on its own panel, so its result is not on the card: the card says what became of the slab.
  const devnet = NETWORK === "devnet";
  const resultVenue = pm ? undefined : venueOf({ trade, bet, read: betRead, devnet });
  const closedVenue = pm ? undefined : venueOf({ trade: closedTrade, bet: closedBet, read: betRead, devnet });
  // A result: after an exit made here. A sale says its price and where the money went.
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

  // No Loan: it was returned, or sold (perhaps by the Bot while the Player was away).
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
        // a modal dialog sits above everything: while the wait is up the question steps aside, and is there again on Back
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

/** Why a Close trade stopped, in closePhoenixTrade's own words; Try again resumes where the trade stands. */
class CloseOutcome extends Error {}

/** A close or move whose transaction may have landed: the wait does not say it failed, and offers no Try again. */
class CloseMaybeLanded extends SendMaybeLanded {
  constructor(message: string) {
    super();
    this.message = message;
  }
}

/** What the wait says when a Repay or Give up finds the Loan already closed. */
const LOAN_CLOSED = "This Loan has just closed. Back shows what happened.";

/** How many reads in a row may miss a Loan that just paid out before the screen believes them (about 12 seconds). */
const LAGGING_READS = 8;

class NotCaughtUp extends Error {
  constructor() {
    super("the chain has not caught up with the Loan yet");
  }
}

/** The wait before the Loan is read again after a failed read: 2, 4, 8 then every 15 seconds. */
export function loanReadRetryMs(failures: number): number {
  return Math.min(15_000, 2000 * 2 ** failures);
}

/** The Loan could not be read just now: it is read again behind this, and its exits stay one tap away. */
export function LoanUnread({
  canAct,
  pending,
  onRetry,
  onRepay,
  onGiveUp,
}: {
  canAct: boolean;
  /** The exit pressed while the read failed: it runs once the Loan is read. */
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

/** JSON for comparing two trade records, which hold bigints. */
const big = (_key: string, value: unknown) => (typeof value === "bigint" ? value.toString() : value);
