// @vitest-environment happy-dom

import { address } from "@solana/kit";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CheckoutWindow } from "@/components/checkout/CheckoutWindow";
import {
  BALANCE_CHANGED,
  CHANGED,
  NOT_ENOUGH_USDC,
  PREPARE_SLOW,
  PREPARE_WAIT,
} from "@/lib/checkout/payment";
import type { WindowSession } from "@/lib/checkout/session";
import type { Pack } from "@/lib/packs";
import { MOBILE_WALLET_NAME } from "@/lib/wallet/phone";
import { APPROVAL_WAIT } from "@/lib/wallet/wait";
import homePacks from "./fixtures/home/packs.json";
import { BEN_REPORT } from "./fixtures/token-pay";
import { createRoot, type Root } from "./helpers/dataRoot";

// An App's checkout window paying a Pack: the payment is held to the Pack as Ben saw it when he pressed Rip.
const pack = (homePacks.packs as Pack[]).find((p) => p.code === "eionepiece_25");
if (!pack) throw new Error("The home fixtures need the $25 One Piece Pack");
const session: WindowSession = {
  id: "one",
  state: "opened",
  packs: [pack.code],
  app: { id: "ben", name: "Ben's App", theme: { accent: "red", text: "white", background: "black" } },
  look: { ribbon: "show", reveal: "rip" },
  returnUrl: "https://app.test",
};
const sign = vi.fn(async (transaction: Uint8Array) => transaction);
let walletName: string;
const walletOf = (owner: string) => ({
  get name() {
    return walletName;
  },
  address: address(owner),
  signTransaction: sign,
  isCurrent: () => true,
});
let wallet: ReturnType<typeof walletOf>;
/** What the chain says of a swap whose confirmation the window never saw. */
let earlierSwap: "unknown" | "landed" | "failed";
let listHangs: boolean;
let swapReadHangs: boolean;
let submitted: number;
let balance: bigint;
let listed: Pack[];
let reserved: Record<string, unknown>[];
let unexpected: string[];
const rip = { setStage: vi.fn(), expect: vi.fn(), deliver: vi.fn(), fail: vi.fn() };
const sent = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams("session=one&mode=redirect&nonce=visit"),
}));
vi.mock("@/components/Dialog", () => ({
  Dialog: ({ open, children, title }: { open: boolean; children: ReactNode; title: string }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({ begin: () => rip }) }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet, openConnect: vi.fn() }) }));
vi.mock("@/lib/config", async (original) => ({
  ...(await original<typeof import("@/lib/config")>()),
  NETWORK: "mainnet",
}));
vi.mock("@/lib/chain", async (original) => ({
  ...(await original<typeof import("@/lib/chain")>()),
  usdcBalance: async () => balance,
  sendAndConfirm: async () => {
    await sent();
    balance = 25_000_000n;
    return "sent";
  },
}));
vi.mock("@kasor/sdk", async (original) => ({
  ...(await original<typeof import("@kasor/sdk")>()),
  resolveAttempt: () => (swapReadHangs ? new Promise(() => {}) : Promise.resolve({ outcome: earlierSwap })),
}));
vi.mock("@/lib/rpcRetry", async (original) => ({
  ...(await original<typeof import("@/lib/rpcRetry")>()),
  withRetries: <T,>(read: () => Promise<T>) => read(),
}));
vi.mock("@/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("@/lib/tokenSwap")>()),
  swapsOn: () => true,
  quoteSwap: async () => ({
    mode: "ExactOut",
    spendMax: 170_000_000n,
    receiveMin: 12_200_000n,
    impact: 0,
    raw: {},
  }),
  swapTransaction: async () => ({ transaction: new Uint8Array(65), lastValidBlockHeight: 42n }),
}));

const WAIT = { ...APPROVAL_WAIT };
let host: HTMLElement;
let root: Root | undefined;
const button = (words: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent.includes(words) && !b.disabled);
const wait = async (check: () => boolean) => {
  for (let n = 0; n < 80 && !check(); n++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  expect(check(), host.textContent ?? "").toBe(true);
};
const click = async (words: string) => {
  await wait(() => !!button(words));
  await act(async () => button(words)?.click());
};
/** The catalogue as it is now reaches the window. */
async function catalogue(packs: Pack[]) {
  listed = packs;
  await act(async () => {
    await root?.client.invalidateQueries({ queryKey: ["packs"] });
  });
}
const tabIs = (state: "hidden" | "visible") =>
  act(async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  walletName = "Ben";
  wallet = walletOf(BEN_REPORT.wallet);
  earlierSwap = "unknown";
  listHangs = false;
  swapReadHangs = false;
  submitted = 0;
  balance = 12_800_000n;
  listed = [pack];
  reserved = [];
  unexpected = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/cc/generatePack") {
      reserved.push(JSON.parse(String(init?.body)));
      return Response.json({ transaction: "Bw==", purchase: { id: "order" } });
    }
    if (url === "/api/purchases/cancel") return Response.json({});
    if (url === "/api/cc/submitTransaction") {
      submitted++;
      return Response.json({}, { status: 202 });
    }
    if (url.startsWith("/api/purchases/order")) return Response.json({ purchase: { payment: "sent" } });
    if (url === "/api/packs") return listHangs ? new Promise(() => {}) : Response.json({ packs: listed });
    if (url.startsWith("/api/tokens/verdicts?")) return Response.json(BEN_REPORT);
    if (url === "/api/checkout/sessions/one") return Response.json({ session });
    if (url.startsWith("/api/checkout/sessions/one/waiting")) return Response.json({ waiting: [] });
    unexpected.push(url);
    return new Response(null, { status: 404 });
  });
});
const mount = async () => {
  root = createRoot(host);
  await act(async () => root?.render(<CheckoutWindow />));
};
afterEach(() => {
  Object.assign(APPROVAL_WAIT, WAIT);
  PREPARE_WAIT.ms = 30_000;
  expect(unexpected).toEqual([]);
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("closes a $25 swap quote, and says why, when the window shows the Pack at $50", async () => {
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  await catalogue([{ ...pack, price: 50 }]);
  await wait(() => host.textContent.includes(CHANGED));
  expect(host.querySelector(".token-pay")).toBeNull();
  expect(sign).not.toHaveBeenCalled();
  expect(reserved).toEqual([]);
});

it("asks for no swap when a fresh read has the Pack at $50, before the window shows it", async () => {
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  listed = [{ ...pack, price: 50 }];
  await click("Swap SOL");
  await wait(() => host.textContent.includes(CHANGED));
  expect(sign).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
  expect(reserved).toEqual([]);
});

it("never asks $50 for the Pack after a $25 swap, and says no Pack was bought", async () => {
  const confirmation = Promise.withResolvers<void>();
  sent.mockImplementationOnce(() => confirmation.promise);
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sent.mock.calls.length === 1);
  listed = [{ ...pack, price: 50 }];
  await act(async () => confirmation.resolve());
  await wait(() => host.textContent.includes("Your swap went through. No Pack was bought."));
  expect(sign).toHaveBeenCalledTimes(1);
  expect(reserved).toEqual([]);
  await click("Close");
});

it("pays the Pack Ben pressed, on the terms he saw, after his swap", async () => {
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => reserved.length === 1);
  expect(reserved[0]).toMatchObject({ packType: pack.code, price: "25000000" });
  expect(String(reserved[0]?.offer)).toContain(`${pack.code}|25|`);
});

it("stops a Rip in USDC when the Pack's odds changed since it was shown", async () => {
  balance = 25_000_000n;
  await mount();
  await wait(() => !!button("Rip · $25"));
  // The window still shows the Pack as it was; the catalogue's next reading has other odds for it.
  listed = [{ ...pack, tiers: pack.tiers.map((tier) => ({ ...tier, odds: tier.odds / 2 })) }];
  await click("Rip · $25");
  await wait(() => host.textContent.includes(CHANGED));
  expect(sign).not.toHaveBeenCalled();
});

it("lets Ben leave when his wallet app never answers the swap", async () => {
  walletName = MOBILE_WALLET_NAME;
  APPROVAL_WAIT.afterReturnMs = 40;
  sign.mockImplementationOnce(() => new Promise(() => {}));
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sign.mock.calls.length === 1);
  await tabIs("hidden");
  await tabIs("visible");
  await wait(() => host.textContent.includes("Your wallet did not answer."));
  expect(sent).not.toHaveBeenCalled();
  await click("Close");
  await wait(() => !host.querySelector(".token-pay"));
  await wait(() => !!button("Rip · $25"));
});

const lessLikely = {
  ...pack,
  tiers: pack.tiers.map((tier, i) => (i ? tier : { ...tier, odds: tier.odds / 2 })),
};

it("sends no Pack payment the wallet signed while the Pack's odds changed", async () => {
  balance = 25_000_000n;
  const answer = Promise.withResolvers<Uint8Array>();
  sign.mockImplementationOnce(() => answer.promise);
  await mount();
  await click("Rip · $25");
  await wait(() => sign.mock.calls.length === 1);
  await catalogue([lessLikely]);
  await act(async () => answer.resolve(new Uint8Array(65)));
  await wait(() => host.textContent.includes(CHANGED));
  expect(submitted).toBe(0);
});

it("sends no Pack payment signed by a wallet that is no longer the one connected", async () => {
  balance = 25_000_000n;
  const answer = Promise.withResolvers<Uint8Array>();
  sign.mockImplementationOnce(() => answer.promise);
  await mount();
  await click("Rip · $25");
  await wait(() => sign.mock.calls.length === 1);
  wallet = walletOf("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1");
  await catalogue(listed);
  await act(async () => answer.resolve(new Uint8Array(65)));
  await wait(() => !!button("Rip · $25"));
  expect(submitted).toBe(0);
});

it("sends no swap the wallet signed while the Pack's odds changed", async () => {
  const answer = Promise.withResolvers<Uint8Array>();
  sign.mockImplementationOnce(() => answer.promise);
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sign.mock.calls.length === 1);
  await catalogue([lessLikely]);
  await act(async () => answer.resolve(new Uint8Array(65)));
  await wait(() => host.textContent.includes(CHANGED));
  expect(sent).not.toHaveBeenCalled();
  expect(reserved).toEqual([]);
});

it("asks for no second swap while one sent before a reload is still unconfirmed", async () => {
  sent.mockImplementationOnce(() => new Promise(() => {}));
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sent.mock.calls.length === 1);
  // Ben reloads: the swap is on its way and his balance still reads $12.80.
  act(() => root?.unmount());
  await mount();
  await click("Rip · $25");
  await wait(() => host.textContent.includes("Check your previous swap before paying."));
  expect(host.querySelector(".token-pay")).toBeNull();
  expect(sign).toHaveBeenCalledTimes(1);
  // The chain then says it never landed: he may swap again.
  earlierSwap = "failed";
  await act(async () => {
    await root?.client.invalidateQueries({ queryKey: ["token-checkout"] });
  });
  await click("Rip · $25");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sign.mock.calls.length >= 2);
});

it("pays from USDC that a fresh read shows, while the window still shows $12.80", async () => {
  await mount();
  await wait(() => !!button("Rip · $25"));
  balance = 25_000_000n;
  await click("Rip · $25");
  await wait(() => reserved.length === 1);
  expect(host.querySelector(".token-pay")).toBeNull();
  expect(sign).toHaveBeenCalledTimes(1);
});

it("ends a declined swap on Close alone, and Rip starts again", async () => {
  sign.mockRejectedValueOnce(Object.assign(new Error("User rejected the request."), { code: 4001 }));
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => host.textContent.includes("You declined"));
  expect(button("Pick another token")).toBeUndefined();
  await click("Close");
  await click("Rip · $25");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sent.mock.calls.length === 1);
});

it("ends a Rip whose Pack could not be checked in time, and Rip starts again", async () => {
  balance = 25_000_000n;
  await mount();
  await wait(() => !!button("Rip · $25"));
  listHangs = true;
  PREPARE_WAIT.ms = 30;
  await click("Rip · $25");
  await wait(() => host.textContent.includes(PREPARE_SLOW));
  expect(sign).not.toHaveBeenCalled();
  listHangs = false;
  await click("Rip · $25");
  await wait(() => reserved.length === 1);
});

it("asks for no swap when a fresh read at Swap shows USDC that covers the Pack", async () => {
  await mount();
  await click("Rip · $25");
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  // $12.20 arrived from elsewhere while the quote was open.
  balance = 25_000_000n;
  await click("Swap SOL");
  await wait(() => host.textContent.includes(BALANCE_CHANGED));
  expect(sign).not.toHaveBeenCalled();
});

it("sends no Pack payment when a fresh read has other odds once the wallet answered, before the window shows them", async () => {
  balance = 25_000_000n;
  const answer = Promise.withResolvers<Uint8Array>();
  sign.mockImplementationOnce(() => answer.promise);
  await mount();
  await click("Rip · $25");
  await wait(() => sign.mock.calls.length === 1);
  listed = [lessLikely];
  await act(async () => answer.resolve(new Uint8Array(65)));
  await wait(() => host.textContent.includes(CHANGED));
  expect(submitted).toBe(0);
});

it("asks for no swap while a swap this wallet sent from another checkout is unconfirmed", async () => {
  localStorage.setItem(
    `kasor:swap-sent:mainnet:${BEN_REPORT.wallet}`,
    JSON.stringify({ signature: "5".repeat(88), lastValidBlockHeight: "55" }),
  );
  await mount();
  await click("Rip · $25");
  await wait(() => host.textContent.includes("Check your previous swap before paying."));
  expect(host.querySelector(".token-pay")).toBeNull();
  expect(sign).not.toHaveBeenCalled();
});

it("ends a Rip whose earlier swap could not be read in time, and Rip starts again", async () => {
  localStorage.setItem(
    `kasor:swap-sent:mainnet:${BEN_REPORT.wallet}`,
    JSON.stringify({ signature: "5".repeat(88), lastValidBlockHeight: "55" }),
  );
  swapReadHangs = true;
  PREPARE_WAIT.ms = 30;
  await mount();
  await click("Rip · $25");
  await wait(() => host.textContent.includes(PREPARE_SLOW));
  swapReadHangs = false;
  earlierSwap = "failed";
  await click("Rip · $25");
  await wait(() => !!button("$40.00"));
});

it("asks for no Pack payment when a fresh read shows less USDC than the window does", async () => {
  balance = 25_000_000n;
  await mount();
  await wait(() => !!button("Rip · $25"));
  // Ben spent $15 elsewhere: the window still shows $25.
  balance = 10_000_000n;
  await click("Rip · $25");
  await wait(() => host.textContent.includes(NOT_ENOUGH_USDC));
  expect(reserved).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});
