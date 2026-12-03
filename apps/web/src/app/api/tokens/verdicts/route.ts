import { NETWORK, serverRpcUrl } from "@/lib/config";
import { coinGeckoKeys, createCoinGecko } from "@/server/coingecko";
import { jsonRpc } from "@/server/purchases/clients";
import { createVerdictsRoute } from "@/server/tokenVerdictsRoute";

export const dynamic = "force-dynamic";

/**
 * Mainnet wallets only, on every build: a devnet build reads them for the preview. `MAINNET_RPC_URL` sets the RPC; a mainnet
 * build otherwise uses its own server RPC. A devnet build without it answers 503: mainnet has no public fallback.
 */
const rpcUrl = process.env.MAINNET_RPC_URL ?? (NETWORK === "mainnet" ? serverRpcUrl() : undefined);
if (!rpcUrl)
  console.warn(
    JSON.stringify({ level: "warn", msg: "token-verdicts-off", reason: "MAINNET_RPC_URL is not set" }),
  );

export const GET = createVerdictsRoute({
  coingecko: () => createCoinGecko({ keys: coinGeckoKeys(process.env) }),
  rpc: rpcUrl ? jsonRpc(rpcUrl) : undefined,
});
