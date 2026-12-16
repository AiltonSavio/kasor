import { isAddress } from "@solana/kit";
import { USDC_DECIMALS } from "@/lib/money";
import { operatorKeyRefusal } from "./record";
import type { CheckoutStore, StoredSession } from "./store";

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** One pack paid for, from any door: Kasor's own screens, a token page, a page's button or an app's checkout. */
export type OperatorSale = {
  purchase: string;
  reservedAt: number;
  wallet: string;
  pack: string | null;
  /** USDC base units. */
  price: string;
  paymentSignature: string | null;
  delivered: boolean;
  /** Refunded or otherwise resolved without a Card: it earns nobody a fee. */
  resolved: boolean;
  channel: "kasor" | "page" | "button" | "app";
  app?: string;
  page?: string;
  /** The Card's sale through the checkout, when the checkout saw it; `at` is when Kasor recorded it (ms). */
  sold?: { amount: string; signature: string; at: number };
};
export type OperatorPage = { id: string; owner: string; mint: string; title: string; live: boolean };
export type PaidPurchase = {
  id: string;
  createdAt: number;
  wallet: string;
  packType: string | null;
  price: number | null;
  signature: string | null;
  delivered: boolean;
  resolved: boolean;
};

const channelOf = (s: StoredSession | undefined): Pick<OperatorSale, "channel" | "app" | "page"> => {
  if (!s) return { channel: "kasor" };
  if (s.kind === "app") return { channel: "app", app: s.app };
  if (!s.page || s.source === "direct") return { channel: "kasor" };
  return { channel: s.source === "button" ? "button" : "page", page: s.page.id };
};

/**
 * The operator's view of the running server, read with the record's key: every paid pack with the door it came
 * through, every token page with its owner, and what is switched off. `POST { target, blocked }` switches a page, an
 * owner's wallet or a token's mint off or back on; a target named in `TOKEN_PACK_DISABLED` stays off whatever is posted.
 */
export async function operatorReply(
  request: Request,
  deps: {
    key: string | undefined;
    store: Pick<CheckoutStore, "reserved" | "blocked" | "setBlocked">;
    paid: () => PaidPurchase[];
    pages: () => OperatorPage[];
    blockedBySetting: () => string[];
    now: () => number;
  },
): Promise<Response> {
  const refused = operatorKeyRefusal(request, deps.key);
  if (refused) return refused;
  if (request.method === "POST") {
    const body = (await request.json().catch(() => undefined)) as
      | { target?: unknown; blocked?: unknown }
      | undefined;
    const known = (target: string) =>
      isAddress(target) || deps.pages().some((p) => p.id === target) || deps.store.blocked().includes(target);
    if (typeof body?.target !== "string" || typeof body.blocked !== "boolean" || !known(body.target))
      return json(400, { error: "Name a page, a wallet or a mint, and blocked true or false." });
    deps.store.setBlocked(body.target, body.blocked, deps.now());
  }
  const sessions = new Map(deps.store.reserved().map((r) => [r.purchase, r.session]));
  const sales = deps.paid().flatMap((p): OperatorSale[] => {
    if (p.price === null) return [];
    const s = sessions.get(p.id);
    const sold = s?.ended === "sold" && s.purchaseId === p.id && s.saleSignature && s.saleAmount;
    return [
      {
        purchase: p.id,
        reservedAt: p.createdAt,
        wallet: p.wallet,
        pack: p.packType,
        price: String(p.price),
        paymentSignature: p.signature,
        delivered: p.delivered,
        resolved: p.resolved,
        ...channelOf(s),
        ...(sold
          ? { sold: { amount: String(s.saleAmount), signature: String(s.saleSignature), at: s.endedAt ?? 0 } }
          : {}),
      },
    ];
  });
  const setting = deps.blockedBySetting().filter(Boolean);
  return json(200, {
    sales,
    pages: deps.pages(),
    blocked: [
      ...setting.map((target) => ({ target, by: "setting" as const })),
      ...deps.store
        .blocked()
        .filter((t) => !setting.includes(t))
        .map((target) => ({ target, by: "operator" as const })),
    ],
    decimals: USDC_DECIMALS,
  });
}
