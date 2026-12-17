// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { tokenCheckoutApi } from "@/lib/checkout/api";
import { paymentPorts } from "@/lib/checkoutRun/paymentPorts";
import { browserPorts } from "@/lib/checkoutRun/ports";
import { openCheckout } from "@/lib/checkoutRun/session";
import { CC_API, NETWORK } from "@/lib/config";
import { tokenCheckoutRead } from "@/lib/data/checkout";
import { checkoutPorts, revealed } from "./helpers/checkout-ports";
import { opened, shelfPorts } from "./helpers/shelf-ports";

const wallet = {
  name: "Ana",
  address: address("11111111111111111111111111111111"),
  signTransaction: vi.fn(async (bytes: Uint8Array) => bytes),
  signMessage: vi.fn(async () => Uint8Array.of(1)),
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("uses the public checkout in the paid rip and follows a lost submission reply without signing again", async () => {
  const f = shelfPorts();
  f.facts.wallet = wallet.address;
  f.ports.server = tokenCheckoutApi;
  const calls: unknown[] = [];
  f.io.rip = paymentPorts(new QueryClient(), wallet).rip;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    calls.push([init?.method ?? "GET", path, init?.body ? JSON.parse(String(init.body)) : undefined]);
    if (path === "/api/checkout/sessions")
      return Response.json({ session: { ...opened, wallet: wallet.address }, secret: "secret" });
    if (path === "/api/cc/generatePack")
      return Response.json({ transaction: "AQ==", purchase: { id: "order" } });
    if (path === "/api/cc/submitTransaction") throw new Error("Lost response");
    if (path.startsWith("/api/purchases/"))
      return Response.json({ purchase: { payment: "paid", signature: "paid", card: revealed.card } });
    return Response.json({ available: true, amount: 31000000 });
  });
  const run = openCheckout(f.ports);
  await run.shelf(f.facts, f.io).rip();
  const read = ["GET", `/api/purchases/order?network=${NETWORK}`, undefined];
  expect(calls).toEqual([
    ["POST", "/api/checkout/sessions", { wallet: wallet.address, destination: "mint", source: "direct" }],
    [
      "POST",
      "/api/cc/generatePack",
      {
        playerAddress: wallet.address,
        packType: "one",
        price: "25000000",
        offer: "one|25|90|common:1:1:2",
        network: NETWORK,
        attempt: expect.any(String),
        checkout: "pack",
      },
    ],
    ["POST", "/api/cc/submitTransaction", { signedTransaction: "AQ==", network: NETWORK }],
    read,
    read,
    ["GET", `${CC_API}/api/buyback/available?nft=otter`, undefined],
  ]);
  expect(wallet.signTransaction.mock.calls).toEqual([[Uint8Array.of(1)]]);
  expect(f.log).toContain("land pack otter");
});
it("signs the wallet challenge once and sends the rotated secret on Keep", async () => {
  const f = checkoutPorts({ ...revealed, wallet: wallet.address });
  f.ports.wallet = browserPorts(new QueryClient(), "pack", wallet).wallet;
  f.ports.server = tokenCheckoutApi;
  f.ports.cache.forgetSecret();
  const ask = { wallet: wallet.address, payload: JSON.stringify({ action: "recover", id: "pack" }) };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ask.payload));
  const hex = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
  const message = [
    "Kasor Token Pack v2",
    window.location.origin,
    NETWORK,
    wallet.address,
    "recover",
    "pack",
    hex,
    "",
    "nonce",
    "expiry",
  ].join("\n");
  const calls: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    calls.push([init.method, path, JSON.parse(String(init.body))]);
    return Response.json({
      message,
      secret: "new",
      session: { ...revealed, wallet: wallet.address, state: "kept" },
    });
  });
  const run = openCheckout(f.ports);
  await run.recover();
  expect(await run.keep()).toBe(true);
  expect(calls).toEqual([
    ["POST", "/api/checkout/pages", ask],
    ["POST", "/api/checkout/pages", { ...ask, message, signature: "AQ==" }],
    ["POST", "/api/checkout/sessions/pack/keep", { secret: "new" }],
  ]);
  expect(wallet.signMessage.mock.calls).toEqual([[new TextEncoder().encode(message)]]);
});

it.each(["read", "refresh"] as const)(
  "returns from a direct %s on a 429 and keeps the checkout",
  async (move) => {
    const data = new QueryClient();
    const ports = browserPorts(data, opened.id, wallet);
    ports.cache.put(opened);
    const observer = new QueryObserver(data, { ...tokenCheckoutRead(opened.id), refetchOnMount: false });
    const stop = observer.subscribe(() => {});
    const fetch = vi.fn(async () => Response.json({ error: "Too many requests." }, { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    try {
      const finished = vi.fn();
      const result = Promise.resolve(ports.cache[move]()).then(finished, finished);
      await vi.waitFor(() => expect(finished).toHaveBeenCalledOnce());
      await result;
      expect(fetch).toHaveBeenCalledOnce();
      expect(observer.getCurrentResult().error).toMatchObject({ status: 429 });
      expect(ports.cache.current()).toEqual(opened);
      expect(ports.cache.id()).toBe(opened.id);
    } finally {
      stop();
      data.clear();
    }
  },
);

it("does not join a background poll sleeping between attempts", async () => {
  const data = new QueryClient();
  const ports = browserPorts(data, opened.id, wallet);
  ports.cache.put(opened);
  const fetch = vi.fn(async () => Response.json({ session: opened }));
  fetch.mockResolvedValueOnce(Response.json({ error: "Too many requests." }, { status: 429 }));
  vi.stubGlobal("fetch", fetch);
  const observer = new QueryObserver(data, tokenCheckoutRead(opened.id));
  const stop = observer.subscribe(() => {});
  try {
    await vi.waitFor(() => expect(observer.getCurrentResult().failureCount).toBe(1));
    const read = ports.cache.read().catch((error: unknown) => error);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(await read).toEqual(opened);
  } finally {
    stop();
    data.clear();
  }
});
