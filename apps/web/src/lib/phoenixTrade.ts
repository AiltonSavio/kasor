/**
 * The real perp trade on mainnet, on Phoenix (tickets 41 and 68). After the Draw has paid the principal into the Player's
 * wallet: onboard the wallet if Phoenix has not enabled it (the Player signs and pays the account's rent, Phoenix co-signs
 * and submits), then one transaction the Player signs deposits the principal and opens the order, which fills in that
 * transaction. The position is read back from Phoenix; a trade that cannot be placed leaves the USDC in the wallet.
 */
import type { Address, Instruction } from "@solana/kit";
import type { Side } from "./borrow";
import { mayHaveLanded, toBase64 } from "./chain";
import type { MarketKey } from "./markets";
import { formatUsdc } from "./money";
import {
  type PhoenixPosition,
  parsePhoenixExchange,
  phoenixAccountStatus,
  phoenixOnboardingInstructions,
  phoenixPosition,
  phoenixSendRegisterRequest,
} from "./phoenix";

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

export type PhoenixTradeOutcome =
  | { ok: true; signature: string; onboarded: boolean; position: PhoenixPosition }
  | { ok: false; maybe: false; message: string }
  /** The order may be on Phoenix: never offered again. `signature` when the send returned one. */
  | { ok: false; maybe: true; signature?: string; message: string };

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
    message:
      "Your Loan is open. We could not confirm the trade on Phoenix: it may have gone through. Check your position on the Card.",
  });
  const before = await deps.traderState(input.wallet);
  // Checked before the Deposit too; read again here in case the account changed while the Loan was drawn.
  const refusal = phoenixRefusal(before, input.market);
  if (refusal) return notPlaced(refusal);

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
      return position ? { ok: true, signature, onboarded, position } : mayHaveFilled(signature);
    } catch {
      return mayHaveFilled(signature);
    }
  } catch {
    return notPlaced(
      "The trade was not made on Phoenix. Try again, or repay the Loan to take your Card back.",
    );
  }
}
