import { address } from "@solana/kit";

export const NETWORK: "devnet" | "mainnet" =
  process.env.NEXT_PUBLIC_NETWORK === "mainnet" ? "mainnet" : "devnet";

export const CC_API =
  NETWORK === "mainnet" ? "https://gacha.collectorcrypt.com" : "https://dev-gacha.collectorcrypt.com";
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ??
  (NETWORK === "mainnet" ? "https://api.mainnet-beta.solana.com" : "https://api.devnet.solana.com");
export const CHAIN = NETWORK === "mainnet" ? "solana:mainnet" : "solana:devnet";
export const USDC_MINT = address(
  NETWORK === "mainnet"
    ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
    : "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr",
);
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
