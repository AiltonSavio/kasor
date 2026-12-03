import { type Address, address, type Instruction } from "@solana/kit";
import type { Side } from "./borrow";
import { mayHaveLanded, toBase64 } from "./chain";
import type { MarketKey } from "./markets";
import { formatUsdc } from "./money";
import {
  type PhoenixPosition,
  parsePhoenixExchange,
  phoenixAccountStatus,
  phoenixCollateral,
  phoenixLastFill,
  phoenixOnboardingInstructions,
  phoenixPosition,
  phoenixSendRegisterRequest,
  phoenixShare,
} from "./phoenix";
import { EMPTY_READS_TO_CLOSE } from "./phoenixFollow";
import { closeTrade, type SimulatedTrade } from "./trade";

export type PhoenixTradeDeps = {
  traderState: (wallet: Address) => Promise<unknown>;
  registerAnswer: (wallet: Address) => Promise<unknown>;
  sendRegister: (body: ReturnType<typeof phoenixSendRegisterRequest>) => Promise<string>;
  confirm: (signature: string) => Promise<void>;
  exchange: () => Promise<unknown>;
  markPrice: (market: MarketKey) => Promise<bigint>;
  open?: (
    exchange: ReturnType<typeof parsePhoenixExchange>,
    input: {
      wallet: Address;
      market: MarketKey;
      side: Side;
      leverage: number;
      principal: bigint;
      price: bigint;
    },
  ) => Promise<Instruction[]>;
  sign: (instructions: Instruction[]) => Promise<Uint8Array>;
  send: (signed: Uint8Array) => Promise<string>;
  approving?: (asked: boolean) => void;
};

export type PhoenixTradeOutcome =
  | { ok: true; signature: string; onboarded: boolean; position: PhoenixPosition; collateralBefore: bigint }
  | { ok: false; maybe: false; message: string }
  | { ok: false; maybe: true; signature?: string; collateralBefore: bigint; message: string };

export function phoenixRefusal(traderState: unknown, market: MarketKey): string | undefined {
  return phoenixPosition(traderState, market)
    ? `You already have a ${market} position on Phoenix. Choose another market, or close that position first.`
    : undefined;
}

export async function placePhoenixTrade(
  input: { wallet: Address; market: MarketKey; side: Side; leverage: number; principal: bigint },
  deps: PhoenixTradeDeps,
): Promise<PhoenixTradeOutcome> {
  const notPlaced = (why: string): PhoenixTradeOutcome => ({
    ok: false,
    maybe: false,
    message: `Your Loan is open and the ${formatUsdc(input.principal)} is in your wallet. ${why}`,
  });
  const mayHaveFilled = (signature?: string): PhoenixTradeOutcome => ({
    ok: false,
    maybe: true,
    ...(signature === undefined ? {} : { signature }),
    collateralBefore,
    message:
      "Your Loan is open. We could not confirm the trade on Phoenix: it may have gone through. Check your position on the Card.",
  });
  const before = await deps.traderState(input.wallet);
  const refusal = phoenixRefusal(before, input.market);
  if (refusal) return notPlaced(refusal);
  const { collateral: collateralBefore } = phoenixCollateral(before);

  const sign = async (instructions: Instruction[]) => {
    deps.approving?.(true);
    try {
      return await deps.sign(instructions);
    } finally {
      deps.approving?.(false);
    }
  };
  let onboarded = false;
  try {
    if (phoenixAccountStatus(before) !== "activated") {
      const instructions = await phoenixOnboardingInstructions(
        await deps.registerAnswer(input.wallet),
        input.wallet,
      );
      const signed = await sign(instructions);
      await deps.confirm(await deps.sendRegister(phoenixSendRegisterRequest(toBase64(signed), input.wallet)));
      onboarded = true;
    }
    const open = deps.open ?? (await import("./phoenixOpen")).phoenixOpenInstructions;
    const instructions = await open(parsePhoenixExchange(await deps.exchange()), {
      ...input,
      price: await deps.markPrice(input.market),
    });
    const signed = await sign(instructions);
    let signature: string;
    try {
      signature = await deps.send(signed);
    } catch (e) {
      if (mayHaveLanded(e)) return mayHaveFilled();
      throw e;
    }
    try {
      const position = phoenixPosition(await deps.traderState(input.wallet), input.market);
      return position
        ? { ok: true, signature, onboarded, position, collateralBefore }
        : mayHaveFilled(signature);
    } catch {
      return mayHaveFilled(signature);
    }
  } catch {
    return notPlaced(
      "The trade was not made on Phoenix. Try again, or repay the Loan to take your Card back.",
    );
  }
}

export type PhoenixCloseDeps = {
  traderState: (wallet: Address) => Promise<unknown>;
  exchange: () => Promise<unknown>;
  markPrice: (market: MarketKey) => Promise<bigint>;
  fills: (wallet: Address, market: MarketKey) => Promise<unknown>;
  sign: (instructions: Instruction[]) => Promise<Uint8Array>;
  send: (signed: Uint8Array) => Promise<string>;
  received: (signature: string, wallet: Address) => Promise<bigint | undefined>;
  builders?: typeof import("./phoenixClose");
  save: (trade: SimulatedTrade) => void;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  step?: (i: number) => void;
  amount?: (text: string) => void;
};

export type PhoenixCloseOutcome =
  | { ok: true; returned: bigint }
  | { ok: false; maybe: boolean; message: string };

const CLOSE_READS = 6;
const SENT_SETTLES_MS = 90_000;

export async function closePhoenixTrade(
  trade: SimulatedTrade,
  deps: PhoenixCloseDeps,
): Promise<PhoenixCloseOutcome> {
  const phoenix = trade.phoenix;
  if (trade.simulated || !phoenix) throw new Error("Only a Phoenix trade closes on Phoenix");
  const owner = phoenix.owner;
  const wallet = address(owner);
  const market = trade.market as MarketKey;
  const builders = deps.builders ?? (await import("./phoenixClose"));
  const save = (next: SimulatedTrade) => {
    current = next;
    deps.save(next);
  };
  const withPhoenix = (fields: Partial<NonNullable<SimulatedTrade["phoenix"]>>): SimulatedTrade => ({
    ...current,
    phoenix: { ...current.phoenix, ...fields, owner },
  });
  const readUntil = async (done: (state: unknown) => boolean, reads: number) => {
    let state = await deps.traderState(wallet);
    for (let read = 1; !done(state) && read < reads; read++) {
      await deps.wait(1_500);
      state = await deps.traderState(wallet);
    }
    return state;
  };
  const endingFill = async () => {
    try {
      return phoenixLastFill(await deps.fills(wallet, market), market, trade.filledAt);
    } catch {
      return undefined;
    }
  };

  let current = trade;
  let state: unknown;
  if (current.status !== "closed") {
    // A lagging Phoenix node can answer an empty account: the position is gone only when several reads in a row say so.
    state = await readUntil((s) => phoenixPosition(s, market) !== undefined, EMPTY_READS_TO_CLOSE);
    const position = phoenixPosition(state, market);
    if (!position) {
      const fill = await endingFill();
      save(endedTrade(current, fill?.price ?? (await deps.markPrice(market)), fill?.liquidated ?? false));
    } else {
      const price = await deps.markPrice(market);
      let signature: string;
      try {
        const instructions = await builders.phoenixCloseInstructions(
          parsePhoenixExchange(await deps.exchange()),
          { wallet, market, side: position.side, lots: position.lots, price },
        );
        signature = await deps.send(await deps.sign(instructions));
      } catch (e) {
        if (mayHaveLanded(e)) {
          return {
            ok: false,
            maybe: true,
            message:
              "We could not confirm the close on Phoenix: it may have gone through. The Card checks Phoenix again.",
          };
        }
        return {
          ok: false,
          maybe: false,
          message: "The trade was not closed on Phoenix. It is still open. Try again.",
        };
      }
      deps.step?.(1);
      state = await readUntil((s) => phoenixPosition(s, market) === undefined, CLOSE_READS);
      const fill = await endingFill();
      save({
        ...endedTrade(current, fill?.signature === signature ? fill.price : price, false),
        phoenix: { ...phoenix, close: signature },
      });
      if (phoenixPosition(state, market)) {
        return {
          ok: false,
          maybe: false,
          message:
            "Your trade is closed. Phoenix does not show it yet: try again in a moment to move its USDC to your wallet.",
        };
      }
      return withdrawShare(state);
    }
  }
  deps.step?.(1);
  const sent = current.phoenix?.sent;
  if (sent && deps.now() - sent.at < SENT_SETTLES_MS) {
    return {
      ok: false,
      maybe: true,
      message: "Your last move may still reach your wallet. Wait a minute, then try again.",
    };
  }
  return withdrawShare(state ?? (await deps.traderState(wallet)));

  async function withdrawShare(read: unknown): Promise<PhoenixCloseOutcome> {
    const share = phoenixShare(read, BigInt(current.phoenix?.collateralBefore ?? "0"));
    const earlier = current.phoenix?.sent;
    if (share === 0n) {
      const returned = earlier ? BigInt(earlier.amount) : 0n;
      save(withPhoenix({ returned: returned.toString(), left: undefined, sent: undefined }));
      return { ok: true, returned };
    }
    let signature: string;
    try {
      const instructions = await builders.phoenixWithdrawInstructions(
        parsePhoenixExchange(await deps.exchange()),
        {
          wallet,
          amount: share,
        },
      );
      signature = await deps.send(await deps.sign(instructions));
    } catch (e) {
      if (mayHaveLanded(e)) {
        save(withPhoenix({ left: undefined, sent: { amount: share.toString(), at: deps.now() } }));
        return {
          ok: false,
          maybe: true,
          message: `Your trade is closed. We could not confirm the move of ${formatUsdc(share)} to your wallet: it may have gone through. Check your wallet before moving it again.`,
        };
      }
      save(withPhoenix({ left: share.toString(), sent: undefined }));
      return {
        ok: false,
        maybe: false,
        message: `Your trade is closed. ${formatUsdc(share)} is still on Phoenix: try again to move it to your wallet.`,
      };
    }
    const returned = (await deps.received(signature, wallet)) ?? share;
    save(
      withPhoenix({ returned: returned.toString(), withdraw: signature, left: undefined, sent: undefined }),
    );
    deps.amount?.(formatUsdc(returned));
    return { ok: true, returned };
  }
}

function endedTrade(trade: SimulatedTrade, price: bigint, liquidated: boolean): SimulatedTrade {
  const closed =
    trade.entryPrice === undefined
      ? { ...trade, status: "closed" as const }
      : closeTrade(trade, price, Date.now());
  return liquidated && closed.phoenix
    ? { ...closed, phoenix: { ...closed.phoenix, liquidated: true } }
    : closed;
}
