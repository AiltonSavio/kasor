"use client";

import { address } from "@solana/kit";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { niceName } from "@/lib/cardName";
import { usdcBalance } from "@/lib/chain";
import { collectClaim, collectedAmount, readClaimBalance } from "@/lib/claim";
import { NETWORK } from "@/lib/config";
import { sendAndConfirmFailure } from "@/lib/errors";
import { fetchExitOf, fetchLastExit, type LoanExit } from "@/lib/exit";
import { playerSettle, reclaimWithDebt } from "@/lib/exits";
import { describeError } from "@/lib/flow";
import { browserStore, recordSold, saleRecordFromExit, soldRecord } from "@/lib/history";
import { reclaimOutcome } from "@/lib/live";
import { type LoanRef, lastLoan, refOf } from "@/lib/loanRef";
import { fetchLoanForCard, type OpenLoan } from "@/lib/loans";
import { watchLoan } from "@/lib/loanWatch";
import { DEFAULT_MARKET } from "@/lib/markets";
import { formatOwed, formatUsdc } from "@/lib/money";
import { getPositions } from "@/lib/predict/api";
import { recoverBet } from "@/lib/predict/recover";
import { type StoredBet, saveBet, takenPositions } from "@/lib/predict/store";
import { type BetRead, loadBet, nextPollDelayMs, readBetState, runClaim } from "@/lib/predictRun";
import { type Candle, chartPoints, fetchCandles } from "@/lib/priceHistory";
import { saveLoanReceipt, saveReceipt } from "@/lib/receipts";
import { offerExpired, prepareSale, type SaleOffer, singleFlight } from "@/lib/sale";
import { SIMULATED_TAG } from "@/lib/simulated";
import {
  closeTrade,
  fetchMarketPrice,
  fillTrade,
  isFilled,
  loadTrade,
  markTrade,
  type SimulatedTrade,
  saveTrade,
} from "@/lib/trade";
import { type CardInfo, fetchCardInfo } from "@/lib/useYours";
import { Badge } from "./Badge";
import { BetReceipt } from "./BetReceipt";
import { CardData } from "./CardData";
import { CardImage } from "./CardImage";
import { ClosedLoan } from "./ClosedLoan";
import { ExplorerLink } from "./ExplorerLink";
import { Pending } from "./Pending";
import { PerpLoan } from "./PerpLoan";
import { PredictionLoan } from "./PredictionLoan";
import { type SaleAsk, SaleConfirm } from "./SaleConfirm";
import { CardScreenSkeleton } from "./Skeletons";
import { SoldView } from "./SoldView";
import { Stage } from "./Stage";
import { useLoanReceipt } from "./useReceipt";
import { useWallet } from "./WalletContext";

type Result =
  | { kind: "returned"; headline: string; line: string; signature?: string }
  | { kind: "sold"; price: bigint; receive: bigint; signature?: string };

const STEPS = [
  { key: "requested", label: "Order sent" },
  { key: "open", label: "Filled" },
  { key: "closed", label: "Closed" },
] as const;

/** The three separate states of the simulated order, with its prices, under a head that says the trade is simulated. */
function TradeSteps({ trade }: { trade: SimulatedTrade }) {
  const at = STEPS.findIndex((s) => s.key === trade.status);
  return (
    <div className="steps-trade">
      <p className="receipt-block-head">
        Your trade <span className="sim-tag">{SIMULATED_TAG}</span>
      </p>
      <ol aria-label="Order status">
        {STEPS.map((step, i) => (
          <li key={step.key} className={i <= at ? "done" : ""} aria-current={i === at ? "step" : undefined}>
            {step.label}
            {step.key === "open" && trade.entryPrice !== undefined
              ? ` at ${formatUsdc(trade.entryPrice)}`
              : ""}
            {step.key === "closed" && trade.exitPrice !== undefined
              ? ` at ${formatUsdc(trade.exitPrice)}`
              : ""}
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
  const { wallet } = useWallet();
  const [loan, setLoan] = useState<OpenLoan | null>();
  const [info, setInfo] = useState<CardInfo>();
  const [trade, setTrade] = useState<SimulatedTrade>();
  const [price, setPrice] = useState<bigint>();
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  const [failed, setFailed] = useState(false);
  /** What the Claim account holds for this Player, or undefined until it has been read (a failed read leaves it unknown). */
  const [claimRead, setClaimRead] = useState<bigint>();
  const claimable = claimRead ?? 0n;
  /** What the Player just collected, kept to say so once the button has gone. */
  const [collected, setCollected] = useState<bigint>();
  const [collectSignature, setCollectSignature] = useState<string>();
  const [busy, setBusy] = useState<"reclaim" | "settle" | "collect" | "claim" | undefined>();
  const [bet, setBet] = useState<StoredBet>();
  const [betRead, setBetRead] = useState<BetRead>();
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Result>();
  /** The question before a Card is given up: Collector Crypt's price, the Loan it repays and what is left. */
  const [sale, setSale] = useState<SaleAsk>();
  /** One action at a time: a second tap while a transaction is on its way sends nothing. */
  const once = useMemo(() => singleFlight((run: () => Promise<void>) => run()), []);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [exit, setExit] = useState<LoanExit>();
  const [exitRead, setExitRead] = useState(false);
  /** The Loan this screen is about: the open one, or once it has closed, the Card's last Loan this browser remembers. */
  const [ref, setRef] = useState<LoanRef>();
  const borrowReceipt = useLoanReceipt(ref, "borrow");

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

  // A Loan this browser remembers no bet for: on mainnet the bet is looked for among the Player's positions at Jupiter, so a real bet is
  // never lost from view when storage was cleared or the Card is opened on another device. Elsewhere, or when none is found, the Card
  // shows the Loan alone.
  const loanDrawnAt = loan?.drawnAt;
  const loanPrincipal = loan?.principal;
  const loanNumber = loan?.loanNumber;
  useEffect(() => {
    if (NETWORK !== "mainnet" || !wallet || loanDrawnAt === undefined || loanPrincipal === undefined) return;
    if (loanNumber === undefined) return;
    const here = { card, loanNumber, drawnAt: loanDrawnAt };
    if (loadBet(here) || loadTrade(here)) return;
    let cancelled = false;
    getPositions(wallet.address)
      .then((positions) => {
        if (cancelled || loadBet(here)) return;
        const found = recoverBet({
          card,
          loanNumber,
          owner: wallet.address,
          drawnAt: loanDrawnAt,
          principal: loanPrincipal,
          positions,
          taken: takenPositions(),
        });
        if (!found) return;
        saveBet(found);
        setBet(found);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [card, wallet, loanDrawnAt, loanPrincipal, loanNumber]);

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

  // The Loan is gone but the simulated order is still open: someone else sold the Card, so the order closes now.
  useEffect(() => {
    if (loan !== null || !trade || trade.status === "closed" || !isFilled(trade)) return;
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
  const mark =
    trade && isFilled(trade)
      ? markTrade(
          trade,
          trade.status === "closed" && trade.exitPrice ? trade.exitPrice : (price ?? trade.entryPrice),
        )
      : undefined;

  const closeSimulated = () => {
    if (!trade || !isFilled(trade)) return trade;
    const closed = closeTrade(trade, price ?? trade.entryPrice, Date.now());
    saveTrade(closed);
    setTrade(closed);
    return closed;
  };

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

  const repayNow = async () => {
    if (!wallet || !loan) return;
    setBusy("reclaim");
    setError(undefined);
    try {
      const owed = loan.principal + loan.fee;
      if ((await usdcBalance(wallet.address)) < owed) {
        throw new Error(`You need ${formatOwed(owed)} of USDC in this wallet to take the Card back.`);
      }
      const pnl = mark?.pnl ?? 0n;
      const signature = await reclaimWithDebt(wallet, loan);
      saveLoanReceipt(refOf(loan), "repay", signature);
      closeSimulated();
      setResult({
        kind: "returned",
        signature,
        ...reclaimOutcome({
          cardName: info?.name ?? "your Card",
          pnl,
          fee: loan.fee,
          bet: bet !== undefined && trade === undefined,
        }),
      });
      setLoan(null);
    } catch (e) {
      if (!(await closedMeanwhile())) setError(sendAndConfirmFailure(e) ?? describeError(e));
    } finally {
      setBusy(undefined);
    }
  };

  const repay = () => once(repayNow);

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

  /** Give up the Card, last step: the sale at the Quote the Player was shown. */
  const sellAt = async (shown: SaleOffer) => {
    if (!wallet || !loan) return;
    setBusy("settle");
    setError(undefined);
    try {
      let offer = shown;
      if (offerExpired(offer, Math.floor(Date.now() / 1000))) {
        // The Quote ran out while the Player read it. A new one at the same price is the same sale; another price is put
        // to them again instead of being sold at.
        const fresh = await prepareSale(loan);
        if (fresh.split.price !== offer.split.price) {
          setSale({ phase: "ready", offer: fresh, changed: true });
          return;
        }
        offer = fresh;
      }
      const { signature } = await playerSettle(wallet, loan, offer.quote);
      saveLoanReceipt(refOf(loan), "giveup", signature);
      // What the receipt says is what the chain did, from the sale's own event; the offer's arithmetic when it cannot be read.
      const event = await fetchExitOf(signature);
      const done =
        event?.kind === "settled"
          ? { price: event.price, received: event.toPlayer }
          : { price: offer.split.price, received: offer.split.received };
      // The Card is gone: Your Cards keeps a record of the sale, with the price and what the Player received.
      recordSold(browserStore(), wallet.address, {
        card,
        name: info?.name ?? "Your Card",
        imageUrl: info?.imageUrl,
        refund: done.received.toString(),
        price: done.price.toString(),
        at: Date.now(),
        signature,
      });
      closeSimulated();
      setSale(undefined);
      setResult({ kind: "sold", signature, price: done.price, receive: done.received });
      setLoan(null);
    } catch (e) {
      setSale(undefined);
      if (!(await closedMeanwhile())) setError(sendAndConfirmFailure(e) ?? describeError(e));
    } finally {
      setBusy(undefined);
    }
  };
  const confirmSale = () => {
    if (sale?.phase !== "ready") return;
    const { offer } = sale;
    void once(() => sellAt(offer));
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

  const collect = () => once(collectNow);
  const collectNow = async () => {
    if (!wallet) return;
    setBusy("collect");
    setError(undefined);
    try {
      const amount = claimable;
      const signature = await collectClaim(wallet);
      saveReceipt(wallet.address, "collect", signature);
      setCollectSignature(signature);
      setCollected((await collectedAmount(signature, wallet.address)) ?? amount);
      await refreshClaim();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(undefined);
    }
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

  const resultSteps = trade ? (
    <TradeSteps trade={trade} />
  ) : bet ? (
    <BetReceipt bet={bet} read={betRead} />
  ) : null;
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
        done="/"
      >
        {resultSteps}
      </SoldView>
    );
  }
  if (result) {
    return (
      <main className="screen">
        {art(null)}
        <div className="below center">
          <h1 className="title">{result.headline}</h1>
          <p className="subtitle">
            {result.line}{" "}
            <ExplorerLink
              signature={result.signature}
              network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
              what="repayment"
            />
          </p>
          {resultSteps}
        </div>
        <div className="actions">
          <Link className="btn primary" href="/">
            Done
          </Link>
        </div>
      </main>
    );
  }

  // No Loan: it was returned, or sold (perhaps by the Bot while the Player was away).
  if (loan === null) {
    return (
      <ClosedLoan
        card={card}
        name={info.name}
        imageUrl={info.imageUrl}
        mine={wallet !== undefined && info.owner === wallet.address}
        hadTrade={trade !== undefined || bet !== undefined}
        exit={exit}
        exitRead={exitRead}
        steps={resultSteps ?? undefined}
        error={error}
        claimable={claimable}
        claimLeft={claimRead}
        collected={collected}
        collectSignature={collectSignature}
        busy={busy !== undefined}
        onCollect={collect}
      />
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
            {niceName(info.name)}. Nothing is owed. Go home to continue or take it back.
          </p>
        </div>
        <div className="actions">
          <Link className="btn primary" href="/">
            Home
          </Link>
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
    <SaleConfirm
      ask={sale}
      selling={busy === "settle"}
      onConfirm={confirmSale}
      onBack={() => setSale(undefined)}
    />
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
        mark={mark}
        price={price}
        now={now}
        points={points}
        isPlayer={isPlayer}
        busy={busy}
        error={error}
        steps={trade ? <TradeSteps trade={trade} /> : undefined}
        facts={<CardData card={card} />}
        onReclaim={repay}
        onGiveUp={openSale}
      />
      {saleDialog}
    </>
  );
}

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
            <button type="button" className="btn primary" disabled={pending !== undefined} onClick={onRepay}>
              {pending === "repay" ? <Pending>Reading the Loan</Pending> : "Repay"}
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={pending !== undefined}
              onClick={onGiveUp}
            >
              {pending === "giveup" ? <Pending>Reading the Loan</Pending> : "Give up the Card"}
            </button>
          </>
        ) : null}
        <button type="button" className="btn-quiet" onClick={onRetry}>
          Try again
        </button>
      </div>
    </main>
  );
}
