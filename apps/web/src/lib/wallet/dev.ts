import { address } from "@solana/kit";
import { fromBase64, toBase64 } from "../chain";
import { DEV_WALLET_NAME } from "./names";
import type { AppWallet } from "./types";

const ENDPOINT = "/api/dev-wallet";

/** The dev-only wallet exists in development builds only. */
export const DEV_WALLET_ENABLED = process.env.NODE_ENV !== "production";

/** Resolves to the dev wallet when the server has a throwaway key configured, otherwise to undefined. */
export async function connectDevWallet(): Promise<AppWallet | undefined> {
  if (!DEV_WALLET_ENABLED) return undefined;
  const res = await fetch(ENDPOINT);
  if (!res.ok) return undefined;
  const { address: addr } = (await res.json()) as { address: string | null };
  if (!addr) return undefined;
  return {
    name: DEV_WALLET_NAME,
    address: address(addr),
    async signTransaction(transaction) {
      const signed = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transaction: toBase64(transaction) }),
      });
      const body = (await signed.json()) as { transaction?: string; error?: string };
      if (!signed.ok || !body.transaction) throw new Error(body.error ?? "Dev wallet could not sign");
      return fromBase64(body.transaction);
    },
  };
}
