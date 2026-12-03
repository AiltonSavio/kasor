import { address } from "@solana/kit";
import { MAINNET_RPC_MISSING } from "./rpcSetting";

export type Network = "devnet" | "mainnet";

/** Devnet unless `NEXT_PUBLIC_NETWORK=mainnet` at build time. */
export const NETWORK: Network = process.env.NEXT_PUBLIC_NETWORK === "mainnet" ? "mainnet" : "devnet";

/**
 * Everything that differs between the two clusters. Every default the app falls back to comes from this table, picked by
 * NETWORK, so a mainnet build cannot reach a devnet endpoint, chain or mint by leaving a setting out.
 */
export const NETWORKS = {
  devnet: {
    rpc: "https://api.devnet.solana.com",
    chain: "solana:devnet",
    ccApi: "https://dev-gacha.collectorcrypt.com",
    marketApi: "https://dev-api.collectorcrypt.com",
    usdcMint: "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
    limits: { maxDrawBps: 7500, feeBps: 100, maxLoan: 500_000_000n, maxOutstanding: 1_000_000_000n },
  },
  mainnet: {
    // none: a mainnet build is given its own RPC (`MAINNET_RPC_MISSING`)
    rpc: undefined,
    chain: "solana:mainnet",
    ccApi: "https://gacha.collectorcrypt.com",
    marketApi: "https://api.collectorcrypt.com",
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    // the launch Config (ticket 16, decided 2026-11-29: "90/1"): 90% of the Buyback Price, a 1% fee, $35 a Loan, $100 in all
    limits: { maxDrawBps: 9000, feeBps: 100, maxLoan: 35_000_000n, maxOutstanding: 100_000_000n },
  },
} as const satisfies Record<
  Network,
  {
    /** The cluster's public endpoint, the fallback when no RPC is set. */
    rpc: string | undefined;
    chain: `solana:${string}`;
    ccApi: string;
    marketApi: string;
    usdcMint: string;
    /**
     * The Loan limits the cluster's Config is set to (`max_draw_bps`, `fee_bps`, `max_loan`, `max_outstanding`; USDC in base
     * units). Screens state them until the live Config is read (`useLoanLimits`), which then replaces them.
     */
    limits: { maxDrawBps: number; feeBps: number; maxLoan: bigint; maxOutstanding: bigint };
  }
>;

export const NET = NETWORKS[NETWORK];
export const CC_API = NET.ccApi;
/** The browser's path to the server's RPC proxy, which holds the provider's API key. */
export const RPC_PROXY_PATH = "/api/rpc";
/**
 * Where reads and sends go. The browser uses the proxy when this build was made with `RPC_UPSTREAM_URL` set (next.config
 * turns that into the flag `NEXT_PUBLIC_RPC_PROXY`, never the URL), else the network's public endpoint. The server asks the
 * upstream itself. `NEXT_PUBLIC_RPC_URL` overrides both. Mainnet has no public endpoint, so there it is always the proxy
 * (next.config refuses a mainnet build with neither setting).
 */
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ??
  (typeof window === "undefined"
    ? (process.env.RPC_UPSTREAM_URL ?? NET.rpc ?? RPC_PROXY_PATH)
    : process.env.NEXT_PUBLIC_RPC_PROXY === "1" || !NET.rpc
      ? RPC_PROXY_PATH
      : NET.rpc);

/** What a server's RPC setting falls back to: devnet's public endpoint; on mainnet, `NEXT_PUBLIC_RPC_URL`, else it throws. */
export function fallbackRpc(): string {
  const rpc = NET.rpc ?? process.env.NEXT_PUBLIC_RPC_URL;
  if (!rpc) throw new Error(MAINNET_RPC_MISSING);
  return rpc;
}

/** The RPC the Attestor and the drip read: their own when set, else the upstream the proxy forwards to, else the fallback. */
export const serverRpcUrl = () =>
  process.env.ATTESTOR_RPC_URL ?? process.env.RPC_UPSTREAM_URL ?? fallbackRpc();
export const CHAIN = NET.chain;
export const USDC_MINT = address(NET.usdcMint);
/** The devnet USDC faucet; the mainnet build compiles its button out. */
export const USDC_FAUCET_PROGRAM = address("4sN8PnN2ki2W4TFXAfzR645FWs8nimmsYeNtxM8RBK6A");

/** Pack types tried in order; the first whose machine is not empty is ripped. Stocked on devnet on 2026-11-22. */
export const PACK_TYPES = ["onepiece_50", "pokemon_50", "pokemon_250"];

/** Devnet USDC minted by the faucet button. */
export const FAUCET_USDC = 100n;

export const COLLECTION = address("CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac");
export const CORE_PROGRAM = address("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
/**
 * The one address the server's pack probes ask `generatePack` from. It holds nothing; the unpaid pack each successful probe makes
 * stays pending on Collector Crypt's side until it expires (under two hours, seen 2026-11-26). Keep it ONE fixed address: a fresh
 * address per probe gets around Collector Crypt's own guard ("Too many pending packs") and floods their system with abandoned
 * packs. When the guard answers, the probe is unknown and the last known answer stands.
 */
export const PROBE_ADDRESS = "6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8";

/** How long a Buyback Window is, in seconds: 30 days on devnet, 72 hours on mainnet. */
export const WINDOW_SECS = NETWORK === "mainnet" ? 72 * 3600 : 30 * 86_400;
