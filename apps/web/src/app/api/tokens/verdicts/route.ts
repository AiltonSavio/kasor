import { NETWORK, NETWORKS, serverRpcUrl } from "@/lib/config";
import { coinGeckoKeys, createCoinGecko } from "@/server/coingecko";
import { jsonRpc } from "@/server/purchases/clients";
import { createVerdictsRoute } from "@/server/tokenVerdictsRoute";

export const dynamic = "force-dynamic";

/**
 * Mainnet wallets only, on every build: a devnet build reads them for the preview. `MAINNET_RPC_URL` overrides the RPC;
 * a mainnet build otherwise uses its own server RPC.
 */
const rpcUrl = process.env.MAINNET_RPC_URL ?? (NETWORK === "mainnet" ? serverRpcUrl() : NETWORKS.mainnet.rpc);

export const GET = createVerdictsRoute({
  coingecko: () => createCoinGecko({ keys: coinGeckoKeys(process.env) }),
  rpc: jsonRpc(rpcUrl),
});
