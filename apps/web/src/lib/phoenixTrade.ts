/**
 * The real perp trade on mainnet, on Phoenix (tickets 41 and 68). After the Draw has paid the principal into the Player's
 * wallet: onboard the wallet if Phoenix has not enabled it (the Player signs and pays the account's rent, Phoenix co-signs
 * and submits), then one transaction the Player signs deposits the principal and opens the order, which fills in that
 * transaction. The position is read back from Phoenix; a trade that cannot be placed leaves the USDC in the wallet.
 */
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
import { closeTrade, type SimulatedTrade } from "./trade";

export type PhoenixTradeDeps = {
  /** `GET /v1/trader/state/{wallet}`. */
  traderState: (wallet: Address) => Promise<unknown>;
  /** `POST /v1/exchange/build-register-ixs` with `phoenixRegisterRequest(wallet)`. */
  registerAnswer: (wallet: Address) => Promise<unknown>;
  /** `POST /v1/exchange/send-register-ixs`: Phoenix co-signs and submits; answers the signature. */
  sendRegister: (body: ReturnType<typeof phoenixSendRegisterRequest>) => Promise<string>;
  confirm: (signature: string) => Promise<void>;
  /** `GET /v1/view/exchange`. */
  exchange: () => Promise<unknown>;
  /** Phoenix's mark price in USD micro-units. */
  markPrice: (market: MarketKey) => Promise<bigint>;
  /** The open's instructions (phoenixOpen.ts, loaded on demand). */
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
  /** The Player's wallet signs a transaction of these instructions. */
  sign: (instructions: Instruction[]) => Promise<Uint8Array>;
  /** Sends a signed transaction and waits for its confirmation. */
  send: (signed: Uint8Array) => Promise<string>;
  /** True while the wallet is asked to approve, false once it has signed: the wait screen's "Approve in your wallet". */
  approving?: (asked: boolean) => void;
};

/** `collateralBefore`: what the main account held before the deposit (USDC base units); it stays on Phoenix at the close. */
export type PhoenixTradeOutcome =
  | { ok: true; signature: string; onboarded: boolean; position: PhoenixPosition; collateralBefore: bigint }
  | { ok: false; maybe: false; message: string }
  /** The order may be on Phoenix: never offered again. `signature` when the send returned one. */
  | { ok: false; maybe: true; signature?: string; collateralBefore: bigint; message: string };

/** Why a Phoenix trade in `market` would be refused, from the wallet's trader state; undefined when it may go ahead. */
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
  // Checked before the Deposit too; read again here in case the account changed while the Loan was drawn.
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
    // From here the order is on chain: any failure to read it back is "may have gone through", never "not made".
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
  /** `GET /v1/trader/state/{wallet}`. */
  traderState: (wallet: Address) => Promise<unknown>;
  /** `GET /v1/view/exchange`. */
  exchange: () => Promise<unknown>;
  /** Phoenix's mark price in USD micro-units. */
  markPrice: (market: MarketKey) => Promise<bigint>;
  /** `GET /v1/users/{wallet}/trades_v2` for the market; `{ error }` when Phoenix's history does not know the wallet. */
  fills: (wallet: Address, market: MarketKey) => Promise<unknown>;
  /** The Player's wallet signs a transaction of these instructions. */
  sign: (instructions: Instruction[]) => Promise<Uint8Array>;
  /** Sends a signed transaction and waits for its confirmation. */
  send: (signed: Uint8Array) => Promise<string>;
  /** What the wallet's USDC rose by in a confirmed transaction; undefined when it cannot be read. */
  received: (signature: string, wallet: Address) => Promise<bigint | undefined>;
  /** Keeps the trade as it now stands: the Card follows it even if the run stops later. */
  save: (trade: SimulatedTrade) => void;
  /** Between reads while Phoenix catches up with the close. */
  wait: (ms: number) => Promise<void>;
  /** The wait screen: step 1 (the USDC back to the wallet) once the trade is closed. */
  step?: (i: number) => void;
  /** The figure that came back, once the chain says so: "$34.12". */
  amount?: (text: string) => void;
  /** True while the wallet is asked to approve, false once it has signed. */
  approving?: (asked: boolean) => void;
  /** The builders (phoenixClose.ts, loaded on demand). */
  close?: typeof import("./phoenixClose").phoenixCloseInstructions;
  withdraw?: typeof import("./phoenixClose").phoenixWithdrawInstructions;
};

export type PhoenixCloseOutcome =
  /** `returned`: what reached the wallet (0 when nothing was left of the trade). */
  | { ok: true; returned: bigint }
  /** `maybe`: a transaction may have landed, so it is not offered again as not made. */
  | { ok: false; maybe: boolean; message: string };

/** Reads of Phoenix, 1.5 s apart, before a confirmed close that Phoenix does not show yet is left to the Card. */
const CLOSE_READS = 6;

/**
 * Close trade (ticket 69). The Player signs a reduce-only order that closes the whole position in the Loan's market, then a
 * withdraw of the trade's share of the account (`phoenixShare`) back to USDC in their wallet. Each step is saved as it lands:
 * a trade that is already closed (here, on Phoenix, or by a liquidation) only has its USDC moved back.
 */
export async function closePhoenixTrade(
  trade: SimulatedTrade,
  deps: PhoenixCloseDeps,
): Promise<PhoenixCloseOutcome> {
  const phoenix = trade.phoenix;
  if (trade.simulated || !phoenix) throw new Error("Only a Phoenix trade closes on Phoenix");
  const wallet = address(phoenix.owner);
  const market = trade.market as MarketKey;
  const sign = async (instructions: Instruction[]) => {
    deps.approving?.(true);
    try {
      return await deps.sign(instructions);
    } finally {
      deps.approving?.(false);
    }
  };
  const builders = async () =>
    deps.close && deps.withdraw
      ? { close: deps.close, withdraw: deps.withdraw }
      : {
          close: (await import("./phoenixClose")).phoenixCloseInstructions,
          withdraw: (await import("./phoenixClose")).phoenixWithdrawInstructions,
        };
  /** The fill that ended this trade's position; one from before the trade filled is an earlier position's. */
  const lastFill = async () => {
    try {
      const fill = phoenixLastFill(await deps.fills(wallet, market), market);
      return fill && fill.at >= (trade.filledAt ?? 0) ? fill : undefined;
    } catch {
      return undefined;
    }
  };

  let current = trade;
  let state = await deps.traderState(wallet);
  if (current.status !== "closed") {
    const position = phoenixPosition(state, market);
    if (!position) {
      // Gone before the tap: closed on Phoenix, or liquidated. Nothing to sell; its USDC, if any, still comes back.
      const fill = await lastFill();
      current = endedTrade(current, fill?.price ?? (await deps.markPrice(market)), fill?.liquidated ?? false);
      deps.save(current);
    } else {
      const price = await deps.markPrice(market);
      let signature: string;
      try {
        const { close } = await builders();
        const instructions = await close(parsePhoenixExchange(await deps.exchange()), {
          wallet,
          market,
          side: position.side,
          lots: position.lots,
          price,
        });
        signature = await deps.send(await sign(instructions));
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
      // Confirmed: the order filled all of its lots. Phoenix's API can lag the chain by a read or two.
      for (let read = 1; phoenixPosition(state, market) && read <= CLOSE_READS; read++) {
        await deps.wait(1_500);
        state = await deps.traderState(wallet);
      }
      const fill = await lastFill();
      current = {
        ...endedTrade(current, fill?.signature === signature ? fill.price : price, false),
        phoenix: { ...phoenix, close: signature },
      };
      deps.save(current);
      if (phoenixPosition(state, market)) {
        return {
          ok: false,
          maybe: true,
          message:
            "Your trade is closed. Phoenix does not show it yet: try again in a moment to move its USDC to your wallet.",
        };
      }
    }
  }
  deps.step?.(1);

  const share = phoenixShare(state, BigInt(current.phoenix?.collateralBefore ?? "0"));
  if (share === 0n) {
    current = {
      ...current,
      phoenix: { ...current.phoenix, owner: phoenix.owner, returned: "0", left: undefined },
    };
    deps.save(current);
    return { ok: true, returned: 0n };
  }
  const stillThere = (maybe: boolean): PhoenixCloseOutcome => {
    current = { ...current, phoenix: { ...current.phoenix, owner: phoenix.owner, left: share.toString() } };
    deps.save(current);
    return {
      ok: false,
      maybe,
      message: maybe
        ? `Your trade is closed. We could not confirm the move of ${formatUsdc(share)} to your wallet: it may have gone through. Check your wallet before trying again.`
        : `Your trade is closed. ${formatUsdc(share)} is still on Phoenix: try again to move it to your wallet.`,
    };
  };
  let withdrawSignature: string;
  try {
    const { withdraw } = await builders();
    const instructions = await withdraw(parsePhoenixExchange(await deps.exchange()), {
      wallet,
      amount: share,
    });
    withdrawSignature = await deps.send(await sign(instructions));
  } catch (e) {
    return stillThere(mayHaveLanded(e));
  }
  const returned = (await deps.received(withdrawSignature, wallet)) ?? share;
  const { left: _left, ...rest } = current.phoenix ?? { owner: phoenix.owner };
  current = {
    ...current,
    phoenix: { ...rest, owner: phoenix.owner, returned: returned.toString(), withdraw: withdrawSignature },
  };
  deps.save(current);
  deps.amount?.(formatUsdc(returned));
  return { ok: true, returned };
}

/** The trade closed at `price`; `liquidated` when Phoenix took it. */
function endedTrade(trade: SimulatedTrade, price: bigint, liquidated: boolean): SimulatedTrade {
  const closed =
    trade.entryPrice === undefined
      ? { ...trade, status: "closed" as const }
      : closeTrade(trade, price, Date.now());
  return liquidated && closed.phoenix
    ? { ...closed, phoenix: { ...closed.phoenix, liquidated: true } }
    : closed;
}
