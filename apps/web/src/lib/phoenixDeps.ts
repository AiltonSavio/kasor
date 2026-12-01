/** The network side of a Phoenix trade: Phoenix's public API, the Solana RPC and the Player's wallet. */
import { address, type Signature } from "@solana/kit";
import { confirmSignature, sendAndConfirm } from "./chain";
import { readWalletPayout } from "./claim";
import type { MarketKey } from "./markets";
import { PHOENIX_API, parsePhoenixMarkPrice, phoenixRegisterRequest } from "./phoenix";
import type { PhoenixCloseDeps, PhoenixTradeDeps } from "./phoenixTrade";
import { unsignedTransaction } from "./txs";
import type { AppWallet } from "./wallet/types";

async function phoenixJson(path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(
    `${PHOENIX_API}${path}`,
    body === undefined
      ? undefined
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  );
  if (!res.ok) throw new Error(`Phoenix answered ${res.status}`);
  return res.json();
}

/** Reads the wallet's trader state from Phoenix's public API. */
export const fetchPhoenixTraderState = (wallet: string) => phoenixJson(`/v1/trader/state/${wallet}`);

/**
 * The wallet's fills in a market, newest first (`trades_v2`). Phoenix answers 404 for a wallet its history has never seen:
 * that reads as no fills.
 */
export async function fetchPhoenixFills(wallet: string, market: MarketKey): Promise<unknown> {
  const res = await fetch(
    `${PHOENIX_API}/v1/users/${wallet}/trades_v2?trader_pda_index=0&market_symbol=${market}&limit=20`,
  );
  if (res.status === 404) return { data: [] };
  if (!res.ok) throw new Error(`Phoenix answered ${res.status}`);
  return res.json();
}

/** Phoenix's mark price for a market, in USD micro-units. */
export const fetchPhoenixMarkPrice = async (market: MarketKey) =>
  parsePhoenixMarkPrice(await phoenixJson(`/v1/market/${market}/mark-price`));

/** The close of a real trade (ticket 69): Phoenix's API, the RPC, and the Player's wallet, already watched by the wait. */
export function phoenixCloseDeps(
  wallet: AppWallet,
  wait: Pick<PhoenixCloseDeps, "save" | "step" | "amount">,
): PhoenixCloseDeps {
  return {
    traderState: fetchPhoenixTraderState,
    exchange: () => phoenixJson("/v1/view/exchange"),
    markPrice: fetchPhoenixMarkPrice,
    fills: fetchPhoenixFills,
    sign: async (instructions) =>
      wallet.signTransaction(await unsignedTransaction(address(wallet.address), instructions)),
    send: (signed) => sendAndConfirm(signed),
    received: (signature, owner) => readWalletPayout(signature, owner),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...wait,
  };
}

export function phoenixTradeDeps(wallet: AppWallet): PhoenixTradeDeps {
  return {
    traderState: fetchPhoenixTraderState,
    registerAnswer: (w) => phoenixJson("/v1/exchange/build-register-ixs", phoenixRegisterRequest(w)),
    sendRegister: async (body) => {
      const answer = (await phoenixJson("/v1/exchange/send-register-ixs", body)) as { signature?: unknown };
      if (typeof answer?.signature !== "string") throw new Error("Phoenix returned no onboarding signature");
      return answer.signature;
    },
    confirm: (signature) => confirmSignature(signature as Signature),
    exchange: () => phoenixJson("/v1/view/exchange"),
    markPrice: fetchPhoenixMarkPrice,
    sign: async (instructions) =>
      wallet.signTransaction(await unsignedTransaction(address(wallet.address), instructions)),
    send: (signed) => sendAndConfirm(signed),
  };
}
