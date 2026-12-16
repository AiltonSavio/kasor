import {
  getForfeitedEventEncoder,
  getReclaimedEventEncoder,
  getSettledEventEncoder,
} from "@kasor/sdk";
import { getBase64Decoder } from "@solana/kit";
import type { Network } from "../../src/lib/config";
import { exitFromLogs, type LoanExit } from "../../src/lib/exit";
import { type FixtureWorld, fixturePorts, manualClock, memoryStore } from "../../src/lib/loanModel/fixtures";
import type { OpenLoan } from "../../src/lib/loans";
import type { Candle } from "../../src/lib/priceHistory";
import type { Receipt } from "../../src/lib/receipts";
import { closeTrade, openSimulatedTrade, type SimulatedTrade, saveTrade } from "../../src/lib/trade";
import type { CardInfo } from "../../src/lib/cardInfo";
import type { LoanActions } from "../../src/components/LoanLayout";
import trading from "./phoenix-trader-state-sol-short.json";
import { inKasor } from "../helpers/kasorLogs";

/**
 * The worlds the Loan fixture pages (`/dev/forfeit/<state>`) show: what the
 * chain, the Venues and this browser's storage hold. The pages feed them to the real open Loan model
 * at the page's clock, so a screen drawn there is what the model derives, never computed by hand.
 */
export type LoanWorld = {
  network: Network;
  world: FixtureWorld;
  /** The Position this browser kept for the Loan. */
  trade?: SimulatedTrade;
  /** The Borrow's own receipt, linked from the debt's tile. */
  receipt: Receipt;
};

export const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
export const CARD = "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy";
const BOT = "Ev4Bgpi3ApTgx91r3mfcwZzi9hD1cantmUJ9qbyLLwZk";
const IMAGE = "/slab-glimmer-otter.webp";
export const DEV_SIGNATURE =
  "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

const SECOND = 1000;
const DAY = 86_400n;
const HOUR = 3_600n;
const LOAN_NUMBER = 12n;

const nothing = () => {};
/** A fixture's Loan screen starts nothing. */
export const IDLE_ACTIONS: LoanActions = {
  locked: false,
  repay: nothing,
  openSale: nothing,
  closeTrade: nothing,
};

/** The fixture's ports over a world, and their clock, which moves only when told. */
export function worldPorts(world: LoanWorld, now: number) {
  const store = memoryStore();
  if (world.trade) saveTrade(world.trade, store);
  const clock = manualClock(now);
  return { clock, ports: fixturePorts({ ...world.world, clock, network: world.network, store }) };
}

const card = (name: string, owner: string): CardInfo => ({
  standard: "core",
  borrowable: true,
  address: CARD,
  name,
  imageUrl: IMAGE,
  owner,
});

function loan(input: {
  principal: bigint;
  depositedAt: bigint;
  drawnAt: bigint;
  windowEnd: bigint;
  deadline: bigint;
}): OpenLoan {
  return {
    address: CARD as never,
    state: "drawn",
    standard: "core",
    card: CARD as never,
    player: PLAYER as never,
    loanNumber: LOAN_NUMBER,
    principal: input.principal,
    fee: input.principal / 100n,
    floor: 51_000_000n,
    windowEnd: input.windowEnd,
    deadline: input.deadline,
    depositedAt: input.depositedAt,
    drawnAt: input.drawnAt,
    recoveryAt: input.windowEnd - HOUR,
  };
}

// ---- /dev/forfeit: perps trades, and Loans found closed ----------------------------------------

const OTTER = "2024 #014 Glimmer Otter PSA 10";
const PRICE = 73_400_000n;
const ENTRY = 72_000_000n;

function perpLoan(nowSeconds: bigint, overdue: boolean): OpenLoan {
  const drawnAt = overdue ? nowSeconds - 3n * DAY : nowSeconds - 2n * HOUR;
  const windowEnd = overdue ? nowSeconds - 2n * DAY : nowSeconds + 3n * DAY;
  return loan({
    principal: 30_000_000n,
    depositedAt: drawnAt - 60n,
    drawnAt,
    windowEnd,
    deadline: overdue ? nowSeconds - 6n * HOUR : windowEnd - 4n * HOUR,
  });
}

/** Coinbase's minute candles over the hour since entry: a slow wave up. */
function candles(nowSeconds: number): Candle[] {
  return Array.from({ length: 39 }, (_, k) => {
    const i = k + 1;
    return {
      time: nowSeconds - (40 - i) * 90,
      close: ENTRY + BigInt(Math.round(Math.sin(i / 5) * 400_000 + i * 36_000)),
    };
  });
}

const logLine = (bytes: Uint8Array) => `Program data: ${getBase64Decoder().decode(bytes)}`;

const EXITS = {
  sold: () =>
    getSettledEventEncoder().encode({
      loanNumber: LOAN_NUMBER,
      card: CARD as never,
      player: PLAYER as never,
      caller: BOT as never,
      price: 51_000_000n,
      toPool: 30_300_000n,
      toPlayer: 20_700_000n,
      priorBalance: 0n,
      toClaim: true,
    }),
  repaid: () =>
    getReclaimedEventEncoder().encode({
      loanNumber: LOAN_NUMBER,
      card: CARD as never,
      player: PLAYER as never,
      paid: 30_300_000n,
    }),
  ours: () =>
    getForfeitedEventEncoder().encode({
      loanNumber: LOAN_NUMBER,
      card: CARD as never,
      player: PLAYER as never,
      caller: BOT as never,
      treasury: BOT as never,
      principal: 30_000_000n,
      fee: 300_000n,
      receiptBalance: 2_000_000n,
      receiptSwept: 2_000_000n,
    }),
};

/** The Loan's last Exit, read from its event as the chain logged it. */
function exitOf(kind: keyof typeof EXITS): LoanExit {
  const exit = exitFromLogs(inKasor([logLine(new Uint8Array(EXITS[kind]()))]));
  if (!exit) throw new Error(`the ${kind} event did not decode`);
  return { ...exit, signature: DEV_SIGNATURE };
}

function phoenixLong(): unknown {
  const answer = structuredClone(trading);
  const main = answer.snapshot.subaccounts[0];
  if (!main) throw new Error("the recorded trader state has no main account");
  main.positions = main.positions
    .filter((p) => p.symbol === "SOL")
    .map((p) => ({ ...p, basePositionLots: "124", entryPriceUsd: "72", virtualQuotePositionLots: "-8928000" }));
  const liquidation = main.margin.positions.SOL?.liquidationPrice;
  if (liquidation) Object.assign(liquidation, { value: 481_000, decimals: 4, ui: "48.1000" });
  return answer;
}

const PHOENIX = /^phoenix-(open|back|short|left|liquidated|sold)$/;
const CLOSED = ["sold", "repaid", "ours"] as const;

export function forfeitWorld(state: string, now: number): LoanWorld | undefined {
  const nowSeconds = BigInt(Math.floor(now / SECOND));
  const practice = openSimulatedTrade({
    card: CARD,
    loanNumber: LOAN_NUMBER,
    market: "SOL",
    side: state === "short" ? "short" : "long",
    leverage: 3,
    collateral: 30_000_000n,
    entryPrice: ENTRY,
    now: now - 3_600_000,
  });
  const live = (network: Network, overdue = false) => ({
    network,
    receipt: { signature: DEV_SIGNATURE, network },
    world: {
      loan: perpLoan(nowSeconds, overdue),
      info: card(OTTER, PLAYER),
      price: PRICE,
      candles: candles(Number(nowSeconds)),
    },
  });

  if (state === "live" || state === "short" || state === "overdue")
    return { ...live("devnet", state === "overdue"), trade: practice };
  if (/^repay-token(?:-(list|quote))?$/.test(state)) {
    const world = live("mainnet");
    return { ...world, world: { ...world.world, usdc: 18_100_000n }, trade: practice };
  }

  const phoenix = PHOENIX.exec(state)?.[1];
  if (phoenix) {
    const open: SimulatedTrade = {
      ...practice,
      simulated: false,
      phoenix: { owner: PLAYER, lots: "124", liquidation: "48100000", collateralBefore: "0" },
    };
    const trade: SimulatedTrade =
      phoenix === "open" || phoenix === "sold"
        ? open
        : {
            ...closeTrade(open, phoenix === "liquidated" ? 48_050_000n : 76_200_000n, now),
            phoenix: {
              owner: PLAYER,
              ...(phoenix === "back" ? { returned: "34120000" } : {}),
              ...(phoenix === "short" ? { returned: "21500000" } : {}),
              ...(phoenix === "left" ? { left: "34120000" } : {}),
              ...(phoenix === "liquidated" ? { liquidated: true, returned: "0" } : {}),
            },
          };
    const world = live("mainnet");
    const usdc = phoenix === "short" ? 21_500_000n : 40_000_000n;
    if (phoenix === "sold")
      return {
        ...world,
        trade,
        world: {
          ...world.world,
          loan: null,
          info: card(OTTER, BOT),
          usdc,
          claim: 20_700_000n,
          lastExit: exitOf("sold"),
          phoenixTrader: phoenixLong(),
        },
      };
    return { ...world, trade, world: { ...world.world, usdc, phoenixTrader: phoenixLong() } };
  }

  const closed = CLOSED.find((s) => s === state);
  if (!closed) return undefined;
  const mine = closed === "repaid";
  return {
    network: "devnet",
    receipt: { signature: DEV_SIGNATURE, network: "devnet" },
    trade:
      closed === "sold" || closed === "repaid"
        ? closeTrade(practice, closed === "sold" ? 68_100_000n : PRICE, now)
        : undefined,
    world: {
      loan: null,
      info: card(OTTER, mine ? PLAYER : BOT),
      claim: closed === "ours" ? 2_000_000n : closed === "sold" ? 20_700_000n : 0n,
      lastExit: exitOf(closed),
    },
  };
}
