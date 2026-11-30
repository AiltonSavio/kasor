// A stand-in for this app's own pack routes, for tests of the browser's rip (ticket 61): it answers the reservation, the
// submit and the reads of the Purchase from a script of views, and records what the browser asked.
import { vi } from "vitest";
import type { PurchaseView } from "@/lib/purchaseView";

export const CARD = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

export function view(patch: Partial<PurchaseView> = {}): PurchaseView {
  return {
    id: "p".repeat(32),
    revision: 1,
    network: "devnet",
    wallet: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
    packType: "pokemon_25",
    createdAt: 1,
    updatedAt: 1,
    hold: "used",
    payment: "accepted",
    chain: { seen: "none", error: false },
    locksWallet: true,
    overdue: false,
    ...patch,
  };
}

export const withCard = (image = "https://x/a", final = true) =>
  view({
    payment: "paid",
    signature: "sig",
    chain: { seen: "finalized", error: false },
    card: { address: CARD, name: "Zoro", imageUrl: image, rarity: "Common", insuredValue: 35, final },
  });

export type PackServer = {
  calls: { url: string; method: string; body?: Record<string, unknown>; holder: string | null }[];
  /** What each read of the Purchase answers, in turn; the last one repeats. */
  views: PurchaseView[];
  reserve: () => Response;
  submit: () => Response | Promise<Response>;
  price: () => Response | Promise<Response>;
};

/** Stubs `fetch` with a server whose purchase opens at once, unless the test changes a part. */
export function stubPackServer(patch: Partial<PackServer> = {}): PackServer {
  const server: PackServer = {
    calls: [],
    views: [withCard()],
    reserve: () => json({ transaction: "AAAA", purchase: view({ hold: "live", payment: "unsigned" }) }),
    submit: () => json({ purchase: view() }, 202),
    price: () => json({ available: true, amount: 51_000_000 }),
    ...patch,
  };
  let reads = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      const holder = new Headers(init?.headers).get("x-kasor-holder");
      server.calls.push({ url, method, body, holder });
      if (url.endsWith("/api/cc/generatePack")) return server.reserve();
      if (url.endsWith("/api/cc/submitTransaction")) return server.submit();
      if (url.endsWith("/api/purchases/cancel"))
        return json({ purchase: view({ hold: "cancelled", payment: "unsigned" }) });
      if (url.includes("/api/purchases/")) {
        const next = server.views[Math.min(reads++, server.views.length - 1)];
        return next ? json({ seq: reads, purchase: next }) : json({ error: "no such purchase" }, 404);
      }
      if (url.includes("/api/card-image")) return new Response(new Uint8Array([1]));
      if (url.includes("/buyback/available")) return server.price();
      throw new Error(`unexpected ${method} ${url}`);
    }),
  );
  return server;
}
