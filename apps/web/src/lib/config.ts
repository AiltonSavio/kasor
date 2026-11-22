import { address } from "@solana/kit";

export const CC_API = "https://dev-gacha.collectorcrypt.com";
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? "https://api.devnet.solana.com";
export const CHAIN = "solana:devnet";
export const USDC_MINT = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
export const USDC_FAUCET_PROGRAM = address("4sN8PnN2ki2W4TFXAfzR645FWs8nimmsYeNtxM8RBK6A");

/** Pack types tried in order; the first whose machine is not empty is ripped. Stocked on devnet on 2026-11-22. */
export const PACK_TYPES = ["onepiece_50", "pokemon_50", "pokemon_250"];

/** The spec's limit, used when the on-chain Config cannot be read. */
export const DEFAULT_MAX_DRAW_BPS = 7500;

/** Devnet USDC minted by the faucet button. */
export const FAUCET_USDC = 100n;
