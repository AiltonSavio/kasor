// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import type { WindowSession } from "@/lib/checkout/session";
import { openAppCheckout } from "@/lib/checkoutRun/app";
import { appPorts } from "@/lib/checkoutRun/appPorts";
import { CC_API, NETWORK } from "@/lib/config";
import { checkoutSessionRead } from "@/lib/data/checkout";
import { pack } from "./helpers/shelf-ports";

/** A guard that lets every payment through: these tests are about the requests around it. */
const OPEN = { before: async () => {}, after: async () => {} };

it("follows the App payment through a lost reply and lands its Card without a subscriber", async () => {
  const data = new QueryClient();
  const wallet = {
    name: "Ana",
    address: address("11111111111111111111111111111111"),
    signTransaction: vi.fn(async (bytes: Uint8Array) => bytes),
  };
  const app = { name: "Ben", id: "ben", theme: { accent: "red", background: "black", text: "white" } };
  const opened: WindowSession = {
    id: "pack",
    state: "opened",
    packs: ["one"],
    app,
    look: { ribbon: "hide", reveal: "none", packImage: "logo", cardBack: "back" },
    returnUrl: "https://ben.test/",
  };
  const card = { name: "Otter", address: "otter", imageUrl: null };
  const landing = { ...opened, state: "revealed", card, wallet: wallet.address };
  const key = checkoutSessionRead("pack").queryKey;
  data.setQueryData(key, opened);
  const deliver = vi.fn();
  const begin = vi.fn(() => ({ setStage: vi.fn(), expect: vi.fn(), deliver, fail: vi.fn() }));
  const ports = appPorts(
    data,
    "pack",
    wallet.address,
    () => wallet,
    { mode: "redirect", nonce: "visit" },
    vi.fn(),
    { begin },
  );
  const run = openAppCheckout(ports);
  const leave = run.subscribe(() => {});
  const paths: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    paths.push(path);
    if (path === "/api/cc/generatePack") {
      expect(JSON.parse(String(init?.body))).toEqual({
        playerAddress: wallet.address,
        packType: "one",
        price: "25000000",
        offer: "one|25|90|common:1:1:2",
        network: NETWORK,
        checkout: "pack",
        attempt: expect.any(String),
      });
      return Response.json({ transaction: "AQ==", purchase: { id: "order" } });
    }
    if (path === "/api/cc/submitTransaction") {
      leave();
      throw new Error("offline");
    }
    if (path.startsWith("/api/purchases/"))
      return Response.json({ purchase: { payment: "paid", signature: "paid", card } });
    if (path === "/api/checkout/sessions/pack") return Response.json({ session: landing });
    return Response.json({ available: true, amount: 31000000 });
  });
  try {
    expect(await run.pay(pack, OPEN)).toBe(true);
    const read = `/api/purchases/order?network=${NETWORK}`;
    expect(paths).toEqual([
      "/api/cc/generatePack",
      "/api/cc/submitTransaction",
      read,
      read,
      `${CC_API}/api/buyback/available?nft=otter`,
      "/api/checkout/sessions/pack",
    ]);
    expect(wallet.signTransaction).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(1));
    expect(begin).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "one" }), {
      walletName: "Ana",
      stayOnPage: true,
      scene: false,
      ribbon: false,
      sealImage: "logo",
      sealName: "Ben",
      back: "back",
    });
    expect(deliver).toHaveBeenCalledOnce();
    expect(data.getQueryData(key)).toEqual(landing);
    const stop = run.subscribe(() => {});
    expect(run.state().session).toEqual(landing);
    stop();
  } finally {
    vi.unstubAllGlobals();
    data.clear();
  }
});

it("reveals the delivered Card immediately when the App session read returns 429", async () => {
  const data = new QueryClient();
  const wallet = {
    name: "Ana",
    address: address("11111111111111111111111111111111"),
    signTransaction: vi.fn(async (bytes: Uint8Array) => bytes),
  };
  const session: WindowSession = {
    id: "limited",
    state: "opened",
    packs: ["one"],
    app: { name: "Ben", id: "ben", theme: { accent: "red", background: "black", text: "white" } },
    look: { ribbon: "show", reveal: "rip" },
    returnUrl: "https://ben.test/",
  };
  data.setQueryData(checkoutSessionRead(session.id).queryKey, session);
  const deliver = vi.fn();
  const ports = appPorts(
    data,
    session.id,
    wallet.address,
    () => wallet,
    { mode: "redirect", nonce: "visit" },
    vi.fn(),
    {
      begin: () => ({ setStage: vi.fn(), expect: vi.fn(), deliver, fail: vi.fn() }),
    },
  );
  const run = openAppCheckout(ports);
  const leave = run.subscribe(() => {});
  const card = { name: "Otter", address: "otter", imageUrl: null };
  const limited = vi.fn(() => Response.json({ error: "Too many requests." }, { status: 429 }));
  vi.stubGlobal("fetch", async (path: string) => {
    if (path === "/api/cc/generatePack")
      return Response.json({ transaction: "AQ==", purchase: { id: "order" } });
    if (path === "/api/cc/submitTransaction") throw new Error("offline");
    if (path.startsWith("/api/purchases/"))
      return Response.json({ purchase: { payment: "paid", signature: "paid", card } });
    if (path === "/api/checkout/sessions/limited") return limited();
    return Response.json({ available: true, amount: 31000000 });
  });
  try {
    const payment = run.pay(pack, OPEN);
    await vi.waitFor(() => expect(limited).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledOnce());
    expect(await payment).toBe(true);
    expect(run.state().session).toMatchObject({ id: session.id, state: "revealed", card });
    expect(wallet.signTransaction).toHaveBeenCalledOnce();
    expect(limited).toHaveBeenCalledOnce();
  } finally {
    leave();
    data.clear();
    vi.unstubAllGlobals();
  }
});
