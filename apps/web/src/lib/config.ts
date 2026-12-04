import { address } from "@solana/kit";
import { MAINNET_RPC_MISSING } from "./rpcSetting";

export type Network = "devnet" | "mainnet";

export const NETWORK: Network = process.env.NEXT_PUBLIC_NETWORK === "mainnet" ? "mainnet" : "devnet";

export const NETWORKS = {
  devnet: {
    rpc: "https://api.devnet.solana.com",
    chain: "solana:devnet",
    ccApi: "https://dev-gacha.collectorcrypt.com",
    marketApi: "https://dev-api.collectorcrypt.com",
    usdcMint: "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
    limits: { maxDrawBps: 9000, feeBps: 100, maxLoan: 500_000_000n, maxOutstanding: 1_000_000_000n },
  },
  mainnet: {
    rpc: undefined,
    chain: "solana:mainnet",
    ccApi: "https://gacha.collectorcrypt.com",
    marketApi: "https://api.collectorcrypt.com",
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    limits: { maxDrawBps: 9000, feeBps: 100, maxLoan: 35_000_000n, maxOutstanding: 100_000_000n },
  },
} as const satisfies Record<
  Network,
  {
    rpc: string | undefined;
    chain: `solana:${string}`;
    ccApi: string;
    marketApi: string;
    usdcMint: string;
    limits: { maxDrawBps: number; feeBps: number; maxLoan: bigint; maxOutstanding: bigint };
  }
>;

export const NET = NETWORKS[NETWORK];
export const CC_API = NET.ccApi;
export const RPC_PROXY_PATH = "/api/rpc";
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ??
  (typeof window === "undefined"
    ? (process.env.RPC_UPSTREAM_URL ?? NET.rpc ?? RPC_PROXY_PATH)
    : process.env.NEXT_PUBLIC_RPC_PROXY === "1" || !NET.rpc
      ? RPC_PROXY_PATH
      : NET.rpc);

export function fallbackRpc(): string {
  const rpc = NET.rpc ?? process.env.NEXT_PUBLIC_RPC_URL;
  if (!rpc) throw new Error(MAINNET_RPC_MISSING);
  return rpc;
}

export const serverRpcUrl = () =>
  process.env.ATTESTOR_RPC_URL ?? process.env.RPC_UPSTREAM_URL ?? fallbackRpc();
export const CHAIN = NET.chain;
export const USDC_MINT = address(NET.usdcMint);
export const USDC_FAUCET_PROGRAM = address("4sN8PnN2ki2W4TFXAfzR645FWs8nimmsYeNtxM8RBK6A");

export const PACK_TYPES = ["onepiece_50", "pokemon_50", "pokemon_250"];

export const FAUCET_USDC = 100n;

export const COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
export const CORE_PROGRAM = address("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
export const PROBE_ADDRESS = "6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8";

export const WINDOW_SECS = NETWORK === "mainnet" ? 72 * 3600 : 30 * 86_400;
