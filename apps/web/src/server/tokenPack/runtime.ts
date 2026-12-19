import { NETWORK, serverRpcUrl } from "@/lib/config";
import { coinGeckoKeys, createCoinGecko } from "../coingecko";
import { sharedLimiter } from "../limiter";
import { catalogue, catalogueToSellFrom } from "../packCatalogue";
import { jsonRpc } from "../purchases/clients";
import { createTokenMetadataReader } from "../tokenMetadata";
import { createTokenPackApi } from "./api";

const keys = coinGeckoKeys(process.env);
const coingecko = keys.pro || keys.demo ? createCoinGecko({ keys }) : undefined;
const rpcUrl = process.env.MAINNET_RPC_URL ?? (NETWORK === "mainnet" ? serverRpcUrl() : undefined);

/** On-chain token metadata fallback (DAS `getAsset`) when CoinGecko has no listing for a mint yet. */
export const tokenMetadata = createTokenMetadataReader({
  rpc: rpcUrl ? jsonRpc(rpcUrl) : undefined,
});

/** The count of reads a visitor, or a link preview, may ask of the token screens' CoinGecko cache. */
export const tokenLimiter = sharedLimiter("token-packs", { windowMs: 60_000, max: 30 });

/** The one set of token screen handlers this server runs: its CoinGecko cache is shared with the checkout's checks. */
export const tokenPackApi = createTokenPackApi({
  catalogue,
  network: NETWORK,
  coingecko: coingecko && (() => coingecko),
  metadata: tokenMetadata,
  limiter: tokenLimiter,
});

/** The codes of the Packs on sale, whatever the token: what a checkout may offer and a community page may list. */
export const packsOnSale = async () => ((await catalogueToSellFrom())?.packs ?? []).map((pack) => pack.code);

/** This server's CoinGecko reads, shared by every token screen; undefined without a key. */
export const tokenCoinGecko = () => coingecko;
