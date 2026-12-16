// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CheckoutWindow } from "@/components/checkout/CheckoutWindow";
import type { BulkBuyback } from "@/lib/cards";
import type { WindowSession } from "@/lib/checkout/session";
import { tellApp } from "@/lib/checkout/tellApp";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { buybackRead } from "@/lib/data/cards";
import { checkoutDepositRead, checkoutSessionRead, sessionSettling } from "@/lib/data/checkout";
import { sellCard } from "@/lib/flow";

vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams("session=id"),
}));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: { address: "ana" } }) }));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({}) }));
vi.mock("@/lib/data/packs", () => ({ usePackList: () => ({ packs: [] }) }));
vi.mock("@/lib/data/wallet", () => ({ useUsdcBalance: () => ({}) }));
vi.mock("@/components/TokenPaySheet", () => ({ useTokenPay: () => ({}) }));
const submitted = vi.fn();
const register =
  vi.fn<(id: string, signature: string) => Promise<{ pending: boolean; session: WindowSession }>>();
vi.mock("@/lib/flow", () => ({
  sellCard: vi.fn(
    async (
      _wallet: unknown,
      _card: string,
      _amount: bigint,
      onSigned: (signature: string) => Promise<void>,
    ) => {
      await onSigned("sale");
      submitted();
      return { signature: "sale" };
    },
  ),
}));
vi.mock("@/lib/checkout/tellApp", async (original) => ({
  ...(await original<typeof import("@/lib/checkout/tellApp")>()),
  tellApp: vi.fn(),
  announceOpened: vi.fn(),
}));
vi.mock("@/lib/checkout/api", async (original) => ({
  ...(await original<typeof import("@/lib/checkout/api")>()),
  checkoutApi: { sold: (id: string, sig: string) => register(id, sig) },
  reportSale: async () => sold,
}));
let sold: WindowSession;
it.each(["token", "usdc", "reload", "pricing", "mismatch", "offline"])(
  "one tap and sale recovery: %s",
  async (scenario) => {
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
      returnUrl: "https://app.test/",
      look: { ribbon: "show", reveal: "rip" },
      alwaysSell: false,
      packs: [],
      card: { name: "Zoro", address: "card", imageUrl: null },
    };
    sold = {
      ...session,
      state: "sold",
      sale: { signature: "sale", amount: "31000000" },
      rehearsedSwap: token ? { ...deposit, rehearsed: true } : undefined,
    };
    const pending = { ...session, salePending: "sale" };
    const pricing: WindowSession = { ...sold, rehearsedSwap: undefined, rehearsalPending: true };
    const key = checkoutSessionRead("id").queryKey;
    const registering = Promise.withResolvers<{ pending: boolean; session: WindowSession }>();
    register.mockReturnValue(registering.promise);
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
            <CheckoutWindow />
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
      expect(button?.disabled).toBe(false);
      await act(async () => {
        button?.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(sellCard).toHaveBeenCalledTimes(1);
      expect(register).toHaveBeenCalledWith("id", "sale");
      expect(submitted).not.toHaveBeenCalled();
      await act(async () => {
        if (scenario === "offline") registering.reject(new Error("offline"));
        else
          registering.resolve({
            pending: true,
            session: scenario === "mismatch" ? { ...pending, salePending: "wrong" } : pending,
          });
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      if (scenario === "offline" || scenario === "mismatch") {
        expect(submitted).not.toHaveBeenCalled();
        expect(tellApp).not.toHaveBeenCalled();
        return;
      }
      expect(submitted).toHaveBeenCalledTimes(1);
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
    }
  },
);
