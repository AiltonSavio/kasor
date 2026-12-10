import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { NETWORK, NETWORKS, type Network, serverRpcUrl } from "@/lib/config";
import { jsonRpc } from "@/server/purchases/clients";
import { PACK_TEMPLATES, purchaseStore } from "@/server/purchases/runtime";
import { type CheckoutApp, readAppsFile } from "./apps";
import { CHECKOUT_OFF } from "./refusal";
import { type CheckoutPurchase, createCheckoutRoutes } from "./routes";
import { saleFromTransaction } from "./sale";
import { openCheckoutStore } from "./store";

/**
 * Collector Crypt's buyback payer per network: on devnet the gacha's fee payer, which co-signs a held Card's sale and
 * pays its USDC (seen in every sale since 2026-11). Mainnet's has not been read from a real sale yet, so no session
 * opens there until it is written here.
 */
const BUYBACK_PAYERS: Record<Network, readonly string[]> = {
  devnet: [PACK_TEMPLATES.devnet.feePayer],
  mainnet: [],
};

const APPS_CHECK_MS = 5000;
const KEY = Symbol.for("kasor.checkout");
type Running = { routes?: ReturnType<typeof createCheckoutRoutes>; off?: string };
const slot = globalThis as unknown as { [KEY]?: Running };

/** The registry, read again when its file changes: an app is added by editing the file, without a restart. */
function appsFrom(file: string): () => CheckoutApp[] {
  let held: { apps: CheckoutApp[]; mtime: number; checkedAt: number } | undefined;
  return () => {
    const at = Date.now();
    if (held && at - held.checkedAt < APPS_CHECK_MS) return held.apps;
    try {
      const mtime = statSync(file).mtimeMs;
      if (!held || held.mtime !== mtime) held = { apps: readAppsFile(file), mtime, checkedAt: at };
      else held.checkedAt = at;
    } catch (error) {
      console.error(
        JSON.stringify({ level: "error", msg: "checkout-apps-unreadable", error: String(error) }),
      );
      if (!held) return [];
    }
    return held?.apps ?? [];
  };
}

function purchaseOf(id: string): CheckoutPurchase | undefined {
  const p = purchaseStore()?.get(id);
  if (!p) return undefined;
  const card =
    p.card !== "none" && p.cardAddress && p.cardName && !p.resolution
      ? { address: p.cardAddress, name: p.cardName, imageUrl: p.cardImage }
      : null;
  return {
    wallet: p.wallet,
    packType: p.packType,
    price: p.price === null ? null : BigInt(p.price),
    payment: p.payment,
    signature: p.signature,
    card,
  };
}

/** The checkout's routes on the Node server, beside the purchase record; undefined with the reason when it is off. */
export function checkoutRoutes(
  env: NodeJS.ProcessEnv = process.env,
): { routes: ReturnType<typeof createCheckoutRoutes> } | { off: string } {
  const running = slot[KEY];
  if (running?.routes) return { routes: running.routes };
  if (running?.off) return { off: running.off };
  const off = (why: string) => {
    slot[KEY] = { off: why };
    console.warn(JSON.stringify({ level: "warn", msg: "checkout-off", reason: why }));
    return { off: why };
  };
  if (!env.CHECKOUT_DB_FILE) return off("CHECKOUT_DB_FILE is not set");
  if (!env.CHECKOUT_APPS_FILE) return off("CHECKOUT_APPS_FILE is not set");
  try {
    const store = openCheckoutStore({ file: env.CHECKOUT_DB_FILE, network: NETWORK });
    const rpc = jsonRpc(env.PURCHASE_RPC_URL ?? serverRpcUrl());
    const routes = createCheckoutRoutes({
      network: NETWORK,
      apps: appsFrom(env.CHECKOUT_APPS_FILE),
      store,
      now: Date.now,
      newId: () => randomBytes(16).toString("hex"),
      purchaseOf: async (id) => purchaseOf(id),
      readSale: async (signature) =>
        saleFromTransaction(
          await rpc("getTransaction", [
            signature,
            { encoding: "json", commitment: "finalized", maxSupportedTransactionVersion: 0 },
          ]),
          NETWORKS[NETWORK].usdcMint,
        ),
      buybackPayers: BUYBACK_PAYERS[NETWORK],
    });
    slot[KEY] = { routes };
    return { routes };
  } catch (error) {
    return off(error instanceof Error ? error.message : "the checkout file could not be opened");
  }
}

export async function handleCheckout(request: Request): Promise<Response> {
  const running = checkoutRoutes();
  if ("off" in running)
    return Response.json(
      { error: CHECKOUT_OFF.error, code: CHECKOUT_OFF.code },
      { status: CHECKOUT_OFF.status, headers: { "cache-control": "no-store" } },
    );
  return running.routes.handle(request);
}
