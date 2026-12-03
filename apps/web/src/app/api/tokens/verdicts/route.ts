import { NETWORK, serverRpcUrl } from "@/lib/config";
import { coinGeckoKeys, createCoinGecko } from "@/server/coingecko";
import { jsonRpc } from "@/server/purchases/clients";
import { createVerdictsRoute } from "@/server/tokenVerdictsRoute";

export const dynamic = "force-dynamic";

const rpcUrl = process.env.MAINNET_RPC_URL ?? (NETWORK === "mainnet" ? serverRpcUrl() : undefined);
if (!rpcUrl)
  console.warn(
    JSON.stringify({ level: "warn", msg: "token-verdicts-off", reason: "MAINNET_RPC_URL is not set" }),
  );

export const GET = createVerdictsRoute({
  coingecko: () => createCoinGecko({ keys: coinGeckoKeys(process.env) }),
  rpc: rpcUrl ? jsonRpc(rpcUrl) : undefined,
});
