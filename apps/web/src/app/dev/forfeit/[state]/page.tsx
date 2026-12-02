// DEV ONLY: the live Card, the overdue live Card and the three closed Loans with fixed data and no chain, for design checks.
// Devnet cannot run a Draw under terms version 3 until the program is upgraded, so these screens are verified here.
"use client";

const DEV_SIGNATURE =
  "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

import { getForfeitedEventEncoder, getReclaimedEventEncoder, getSettledEventEncoder } from "@card-margin/sdk";
import { getBase64Decoder } from "@solana/kit";
import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { ClosedLoan } from "@/components/ClosedLoan";
import { PerpLoan } from "@/components/PerpLoan";
import { PhoenixTradePanel } from "@/components/PhoenixTradePanel";
import { receiptTail } from "@/components/Receipt";
import { AnyTokenLine, TokenPaySheet } from "@/components/TokenPaySheet";
import { exitFromLogs } from "@/lib/exit";
import type { OpenLoan } from "@/lib/loans";
import type { StoredBet } from "@/lib/predict/store";
import type { SheetState } from "@/lib/tokenPay";
import { closeTrade, markTrade, openSimulatedTrade, realBack, type SimulatedTrade } from "@/lib/trade";
import { STATES as TOKEN_PAY } from "../../../../../test/fixtures/token-pay";

const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const BOT = "Ev4Bgpi3ApTgx91r3mfcwZzi9hD1cantmUJ9qbyLLwZk";
const CARD = "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy";
const IMAGE = "/slab-glimmer-otter.webp";
const NAME = "2024 #014 Glimmer Otter PSA 10";

const DAY = 86_400n;
const HOUR = 3_600n;

const logLine = (bytes: Uint8Array) => `Program data: ${getBase64Decoder().decode(bytes)}`;

function loan(NOW: bigint, overdue: boolean): OpenLoan {
  const drawnAt = overdue ? NOW - 3n * DAY : NOW - 2n * HOUR;
  const windowEnd = overdue ? NOW - 2n * DAY : NOW + 3n * DAY;
  return {
    address: CARD as never,
    state: "drawn",
    standard: "core",
    card: CARD as never,
    player: PLAYER as never,
    loanNumber: 12n,
    principal: 30_000_000n,
    fee: 300_000n,
    floor: 51_000_000n,
    windowEnd,
    deadline: overdue ? NOW - 6n * HOUR : windowEnd - 4n * HOUR,
    depositedAt: drawnAt - 60n,
    drawnAt,
    recoveryAt: windowEnd - HOUR,
  };
}

const price = 73_400_000n;

const BET = {
  kind: "stand-in",
  card: CARD,
  loanNumber: 12n,
  owner: PLAYER,
  title: "BTC above $100k on Friday?",
  label: "Yes",
  isYes: true,
  amount: 30_000_000n,
  closeTime: 0n,
  placedAt: 0n,
  bet: { isYes: true, closeTime: 0n, placedAt: 0n },
} as unknown as StoredBet;

const BET_READ = {
  state: { kind: "won", payoutMicro: 48_390_000n, claim: "claimed" },
  canClaim: false,
  announcedContractsMicro: null,
  figures: {
    entryPriceUsd: 620_000n,
    markPriceUsd: null,
    valueUsd: null,
    pnlUsd: null,
    paysIfRightUsd: null,
  },
} as const;

const events = {
  sold: [
    logLine(
      new Uint8Array(
        getSettledEventEncoder().encode({
          loanNumber: 12n,
          card: CARD as never,
          player: PLAYER as never,
          caller: BOT as never,
          price: 51_000_000n,
          toPool: 30_300_000n,
          toPlayer: 20_700_000n,
          priorBalance: 0n,
          toClaim: true,
        }),
      ),
    ),
  ],
  repaid: [
    logLine(
      new Uint8Array(
        getReclaimedEventEncoder().encode({
          loanNumber: 12n,
          card: CARD as never,
          player: PLAYER as never,
          paid: 30_300_000n,
        } as never),
      ),
    ),
  ],
  ours: [
    logLine(
      new Uint8Array(
        getForfeitedEventEncoder().encode({
          loanNumber: 12n,
          card: CARD as never,
          player: PLAYER as never,
          caller: BOT as never,
          treasury: BOT as never,
          principal: 30_000_000n,
          fee: 300_000n,
          receiptBalance: 2_000_000n,
          receiptSwept: 2_000_000n,
        }),
      ),
    ),
  ],
} as const;

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const { state } = use(params);
  if (process.env.NODE_ENV === "production") notFound();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // `?unpinned` lets a whole-page screenshot show every row of a receipt, not the pinned buttons over them.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("unpinned"))
      document.documentElement.setAttribute("data-unpinned", "");
  }, []);
  // The clock is read after the page has mounted, so the server's render and the browser's agree.
  if (!mounted) return null;
  const NOW = BigInt(Math.floor(Date.now() / 1000));
  const trade = openSimulatedTrade({
    card: CARD,
    loanNumber: 12n,
    market: "SOL",
    side: state === "short" ? "short" : "long",
    leverage: 3,
    collateral: 30_000_000n,
    entryPrice: 72_000_000n,
    now: Date.now() - 3_600_000,
  });
  const points = Array.from({ length: 40 }, (_, i) => ({
    time: Math.floor(Date.now() / 1000) - (40 - i) * 90,
    price: 72_000_000n + BigInt(Math.round(Math.sin(i / 5) * 400_000 + i * 36_000)),
  }));
  if (state === "live" || state === "overdue" || state === "short") {
    return (
      <PerpLoan
        receipt={{ signature: DEV_SIGNATURE, network: "devnet" }}
        name={NAME}
        imageUrl={IMAGE}
        loan={loan(NOW, state === "overdue")}
        trade={trade}
        mark={markTrade(trade, price)}
        price={price}
        now={NOW}
        points={points}
        isPlayer
        onReclaim={() => {}}
        onGiveUp={() => {}}
      />
    );
  }
  // Ticket 113: the live Loan owes $30.30 and the wallet holds $18.10 of USDC, $12.20 short: the line under Repay, then the sheet on it.
  const repayToken = /^repay-token(?:-(list|quote))?$/.exec(state);
  if (repayToken) {
    const sheet = repayToken[1] ? (TOKEN_PAY[repayToken[1]] as SheetState) : undefined;
    const onLoan =
      sheet && "report" in sheet
        ? ({
            ...sheet,
            report: {
              ...sheet.report,
              due: "30300000",
              short: "12200000",
              gap: "$12.20",
              dueLocal: "$30.30",
              heldLocal: "$18.10",
            },
          } as SheetState)
        : undefined;
    return (
      <>
        {onLoan ? (
          <TokenPaySheet
            open
            purpose="loan"
            state={onLoan}
            onPick={() => {}}
            onBack={() => {}}
            onSwap={() => {}}
            onRetry={() => {}}
            onClose={() => {}}
          />
        ) : null}
        <PerpLoan
          receipt={{ signature: DEV_SIGNATURE, network: "mainnet" }}
          name={NAME}
          imageUrl={IMAGE}
          loan={loan(NOW, false)}
          trade={trade}
          mark={markTrade(trade, price)}
          price={price}
          now={NOW}
          points={points}
          isPlayer
          onReclaim={() => {}}
          repayNote={<AnyTokenLine held={18_100_000n} />}
          onGiveUp={() => {}}
        />
      </>
    );
  }
  // Ticket 69, a real trade on Phoenix: phoenix-<open|back|short|left|liquidated|sold>.
  const phoenixState = /^phoenix-(open|back|short|left|liquidated|sold)$/.exec(state)?.[1];
  if (phoenixState) {
    const real: SimulatedTrade = {
      ...trade,
      simulated: false,
      phoenix: { owner: PLAYER, lots: "124", liquidation: "48100000", collateralBefore: "0" },
    };
    const shown: SimulatedTrade =
      phoenixState === "open" || phoenixState === "sold"
        ? real
        : {
            ...closeTrade(real, phoenixState === "liquidated" ? 48_050_000n : 76_200_000n, Date.now()),
            phoenix: {
              owner: PLAYER,
              ...(phoenixState === "back" ? { returned: "34120000" } : {}),
              ...(phoenixState === "short" ? { returned: "21500000" } : {}),
              ...(phoenixState === "left" ? { left: "34120000" } : {}),
              ...(phoenixState === "liquidated" ? { liquidated: true, returned: "0" } : {}),
            },
          };
    const back = realBack(shown);
    const panel = (owed?: bigint) => (
      <PhoenixTradePanel
        trade={shown}
        owed={owed}
        balance={phoenixState === "short" ? 21_500_000n : 40_000_000n}
        canAct
        busy={false}
        onAct={() => {}}
      />
    );
    if (phoenixState === "sold") {
      return (
        <ClosedLoan
          card={CARD}
          name={NAME}
          imageUrl={IMAGE}
          mine={false}
          hadTrade
          exit={(() => {
            const exit = exitFromLogs(events.sold);
            return exit ? { ...exit, signature: DEV_SIGNATURE } : undefined;
          })()}
          exitRead
          claimable={20_700_000n}
          busy={false}
          onCollect={() => {}}
          trade={panel()}
        />
      );
    }
    const open = loan(NOW, false);
    return (
      <PerpLoan
        receipt={{ signature: DEV_SIGNATURE, network: "mainnet" }}
        name={NAME}
        imageUrl={IMAGE}
        loan={open}
        trade={shown}
        mark={
          back === undefined
            ? { ...markTrade(trade, price), liquidationPrice: 48_100_000n }
            : { pnl: back - shown.collateral, value: back, liquidationPrice: undefined }
        }
        price={price}
        now={NOW}
        points={points}
        isPlayer
        phoenix={panel(open.principal + open.fee)}
        onReclaim={() => {}}
        onGiveUp={() => {}}
      />
    );
  }
  if (state === "sold" || state === "repaid" || state === "repaid-bet" || state === "ours") {
    const tail =
      state === "repaid-bet"
        ? receiptTail({ bet: BET, read: BET_READ })
        : state === "ours"
          ? undefined
          : receiptTail({ trade: closeTrade(trade, state === "sold" ? 68_100_000n : price, Date.now()) });
    return (
      <ClosedLoan
        card={CARD}
        name={NAME}
        imageUrl={IMAGE}
        mine={state === "repaid" || state === "repaid-bet"}
        hadTrade
        exit={(() => {
          const exit = exitFromLogs(events[state === "repaid-bet" ? "repaid" : state]);
          return exit ? { ...exit, signature: DEV_SIGNATURE } : undefined;
        })()}
        exitRead
        steps={tail}
        principal={state === "repaid" || state === "repaid-bet" ? 30_000_000n : undefined}
        claimable={state === "ours" ? 2_000_000n : state === "sold" ? 20_700_000n : 0n}
        busy={false}
        onCollect={() => {}}
      />
    );
  }
  notFound();
}
