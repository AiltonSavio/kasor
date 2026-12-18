// @vitest-environment happy-dom
import { MESSAGE_TYPE } from "@kasor/checkout";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CheckoutWindow } from "@/components/checkout/CheckoutWindow";
import { ToastProvider } from "@/components/Toasts";
import type { BulkBuyback } from "@/lib/cards";
import type { WindowSession } from "@/lib/checkout/session";
import { tellApp } from "@/lib/checkout/tellApp";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { buybackRead } from "@/lib/data/cards";
import { checkoutDepositRead, checkoutSessionRead, sessionSettling } from "@/lib/data/checkout";
import { sellCard } from "@/lib/flow";
import { readFrom } from "./helpers/toasts";

let visit = "";
const sign = vi.fn(async (_bytes: Uint8Array) => Uint8Array.of(2));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams({ session: "id", nonce: visit }),
}));
vi.mock("@/components/WalletContext", () => ({
  useWallet: () => ({ wallet: { address: "ana", signTransaction: sign } }),
}));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({}) }));
vi.mock("@/lib/data/packs", () => ({ usePackList: () => ({ packs: [] }) }));
vi.mock("@/lib/data/wallet", () => ({ useUsdcBalance: () => ({}) }));
vi.mock("@/components/TokenPaySheet", () => ({ useTokenPay: () => ({}) }));
vi.mock("@/lib/flow", async (original) => ({
  ...(await original<typeof import("@/lib/flow")>()),
  sellCard: vi.fn(),
}));
vi.mock("@/lib/data/client", async (original) => ({
  ...(await original<typeof import("@/lib/data/client")>()),
  walletChanged: vi.fn(),
}));
vi.mock("@/lib/checkout/tellApp", async (original) => {
  const actual = await original<typeof import("@/lib/checkout/tellApp")>();
  return { ...actual, tellApp: vi.fn(actual.tellApp) };
});
it.each(
  ["token", "usdc", "mismatch", "offline", "reload", "pricing"].map((scenario) => ({
    scenario,
    title: ["reload", "pricing"].includes(scenario) ? "one tap and sale recovery" : "issued sale handoff",
  })),
)("$title: $scenario", async ({ scenario }) => {
  visit = scenario;
  const token = scenario !== "usdc";
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const data = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const deposit = { mint: "sol", amount: "428100000", decimals: 9 };
  const session: WindowSession = {
    id: "id",
    state: "revealed",
    wallet: "ana",
    app: {
      name: "App",
      id: "app",
      theme: { accent: "red", background: "black", text: "white" },
      depositToken: token ? "sol" : undefined,
    },
    look: { ribbon: "show", reveal: "rip" },
    returnUrl: "https://app.test/",
    packs: [],
    card: { name: "Zoro", address: "card", imageUrl: null },
  };
  const sold: WindowSession = {
    ...session,
    state: "sold",
    sale: { signature: "sale", amount: "31000000" },
    rehearsedSwap: token ? { ...deposit, rehearsed: true } : undefined,
  };
  const pending = { ...session, salePending: "sale" };
  const pricing: WindowSession = { ...sold, rehearsedSwap: undefined, rehearsalPending: true };
  const key = checkoutSessionRead("id").queryKey;
  const path = "/api/checkout/sessions/id";
  const calls: unknown[] = [];
  const read = ["GET", path, undefined];
  const ask = ["POST", `${path}/sell-quote`, { sellFor: "usdc" }];
  const send = ["POST", `${path}/sell`, { approvalId: "approval", signedTransaction: "Ag==" }];
  const answer = Promise.withResolvers<Response>();
  const post = vi.fn();
  const previous = Object.getOwnPropertyDescriptor(window, "opener");
  Object.defineProperty(window, "opener", { configurable: true, value: { postMessage: post } });
  const close = vi.spyOn(window, "close").mockImplementation(() => {});
  let result: WindowSession = session;
  let disconnected = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push([init.method, url, init.body ? JSON.parse(String(init.body)) : undefined]);
    if (url === path) {
      if (disconnected) throw Error("offline");
      return Response.json({ session: result });
    }
    if (url === `${path}/sell-quote`)
      return Response.json({
        session,
        approvalId: "approval",
        transaction: "AQ==",
        sellFor: "usdc",
        solNeedLamports: 900000,
        quote: {
          inAmount: "31000000",
          minOut: "31000000",
          outAmount: "31000000",
          validUntil: "100",
          validForSecs: 60,
          feeLamports: 5000,
        },
      });
    if (url === `${path}/sell`) return answer.promise;
    throw Error(`Unexpected request ${url}`);
  });
  data.setDefaultOptions({ queries: { refetchOnMount: false, retry: false } });
  data.setQueryData(key, scenario === "reload" ? pending : scenario === "pricing" ? pricing : session);
  const priced: BulkBuyback = {
    available: true,
    price: 31000000n,
    expiresAt: new Date(9999999999999),
  };
  data.setQueryData(buybackRead("card").queryKey, priced);
  data.setQueryData(checkoutDepositRead("id", 31000000n).queryKey, {
    ...deposit,
    symbol: "SOL",
    value: "$31",
    reason: "",
    verdict: "can-pay",
    attribution: ATTRIBUTION,
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={data}>
          <ToastProvider>
            <CheckoutWindow />
          </ToastProvider>
        </QueryClientProvider>,
      ),
    );
    const button = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Sell and deposit"),
    );
    if (scenario === "reload" || scenario === "pricing") {
      expect(button).toBeUndefined();
      expect(host.textContent).not.toMatch(/Keep the Card|Deposit in App|Back to App to finish/);
      expect(host.textContent).toContain(
        scenario === "reload" ? "Checking the sale" : "Swapping into SOL. This takes a few seconds.",
      );
      expect(tellApp).not.toHaveBeenCalled();
      expect(sessionSettling(data.getQueryData(key), false)).toBe(true);
      await act(async () => {
        data.setQueryData(key, sold);
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(tellApp).toHaveBeenCalledTimes(1);
      expect(sellCard).not.toHaveBeenCalled();
      return;
    }
    const click = async (label: string) => {
      const target = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes(label));
      expect(target?.disabled, host.textContent ?? "").toBe(false);
      await act(async () => target?.click());
    };
    const opened = [{ type: MESSAGE_TYPE, event: "opened", nonce: visit, session: "id" }, "https://app.test"];
    expect(button?.disabled).toBe(false);
    await click("Sell and deposit");
    expect(calls).toEqual([ask]);
    expect(host.textContent).toContain("31 USDC");
    expect(host.textContent).toContain("0.0009 SOL");
    expect(sign).not.toHaveBeenCalled();
    await click("Approve sale");
    expect(sign).toHaveBeenCalledExactlyOnceWith(Uint8Array.of(1));
    expect(calls).toEqual([ask, send]);
    expect(sellCard).not.toHaveBeenCalled();
    expect(tellApp).not.toHaveBeenCalled();
    expect(post.mock.calls).toEqual([opened]);
    await act(async () => {
      if (scenario === "offline") {
        disconnected = true;
        answer.reject(Error("offline"));
      } else if (scenario === "mismatch") {
        answer.resolve(Response.json({ session: { ...sold, id: "another" } }));
      } else answer.resolve(Response.json({ session: pending }, { status: 202 }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(tellApp).not.toHaveBeenCalled();
    expect(post.mock.calls).toEqual([opened]);
    expect(host.textContent).not.toMatch(/Deposit in App|Back to App to finish|deposited/);
    if (scenario === "mismatch") {
      expect(calls).toEqual([ask, send, read]);
      expect(data.getQueryData(checkoutSessionRead("another").queryKey)).toBeUndefined();
      expect(readFrom(host)).toMatch(/different checkout/i);
      return;
    }
    if (scenario === "offline") {
      expect(calls).toEqual([ask, send, read]);
      expect(host.textContent).not.toMatch(/Sell and deposit|Keep the Card/);
      disconnected = false;
      result = pending;
      await click("Check again");
      expect(calls).toEqual([ask, send, read, read]);
    }
    expect(host.textContent).toContain("Checking the sale");
    expect(tellApp).not.toHaveBeenCalled();
    result = sold;
    await act(async () => {
      await data.refetchQueries({ queryKey: key, exact: true });
      data.setQueryData(key, { ...sold });
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(calls).toEqual(scenario === "offline" ? [ask, send, read, read, read] : [ask, send, read]);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(post.mock.calls).toEqual([
      opened,
      [
        {
          type: MESSAGE_TYPE,
          event: "ended",
          nonce: visit,
          session: "id",
          status: "sold",
          amount: "31000000",
          deposit: token ? deposit : undefined,
        },
        "https://app.test",
      ],
    ]);
    expect(host.textContent).not.toContain("Deposit in App");
    expect(host.textContent).toContain("Back to App to finish your deposit.");
    expect(host.textContent).not.toMatch(/deposited/i);
    if (token) expect(host.textContent).toContain("0.4281 SOL");
    expect(tellApp).toHaveBeenCalledTimes(1);
    expect(tellApp).toHaveBeenCalledWith(
      expect.anything(),
      { session: "id", status: "sold", amount: "31000000", ...(token ? { deposit } : {}) },
      session.returnUrl,
    );
  } finally {
    act(() => root.unmount());
    data.clear();
    close.mockRestore();
    if (previous) Object.defineProperty(window, "opener", previous);
    else Reflect.deleteProperty(window, "opener");
    vi.unstubAllGlobals();
  }
});
