// @vitest-environment happy-dom

import { address } from "@solana/kit";
import { focusManager } from "@tanstack/react-query";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { act, type ReactNode, useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { useTokenPay } from "@/components/TokenPaySheet";
import { MintStore } from "@/components/tokens/MintStore";
import { NotSent } from "@/lib/chain";
import { CHANGED } from "@/lib/checkout/payment";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import * as attempts from "@/lib/checkoutRun/ripAttempt";
import { checkoutInputRead } from "@/lib/data/checkout";
import { publicPageRead } from "@/lib/data/community";
import type { Pack } from "@/lib/packs";
import { NEUTRAL_SEAL } from "@/lib/tokenMedallion";
import type { Published } from "@/lib/tokenPack/community";
import { SHEET_WAIT, SWAP_FAILED, SWAP_SLOW, SWAP_UNKNOWN } from "@/lib/tokenPay";
import { NO_ROUTE, SwapRefused, SwapShort } from "@/lib/tokenSwap";
import { MOBILE_WALLET_NAME } from "@/lib/wallet/names";
import { connectStandardWallet } from "@/lib/wallet/standard";
import type { AppWallet } from "@/lib/wallet/types";
import { APPROVAL_WAIT } from "@/lib/wallet/wait";
import homePacks from "./fixtures/home/packs.json";
import { BEN_REPORT } from "./fixtures/token-pay";
import { createRoot, type Root } from "./helpers/dataRoot";
import { noPurchases } from "./helpers/purchases";
import { readFrom, toastsShown } from "./helpers/toasts";

// The token page's shelf runs the token checkout: these are its payment rules, from Rip to signing.
const pack = (homePacks.packs as Pack[]).find((p) => p.code === "eionepiece_25");
if (!pack) throw new Error("The home fixtures need the $25 One Piece Pack");
const { code } = pack;
const id = "a".repeat(32);
// Ben's wallet from the token-pay fixtures holds SOL ("SOL-mint"), TROLL and XORA, and 12.80 USDC.
const SOL = "SOL-mint";
const WSOL = "So11111111111111111111111111111111111111112";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const sign = vi.fn(async (transaction: Uint8Array) => {
  if (transaction[0] === 7) throw new Error("Pack payment failed.");
  return transaction;
});
let walletName: string;
/** Ben's wallet as the wallet context hands it: a reconnect hands a new object for the same address. */
const benWallet = () => ({
  get name() {
    return walletName;
  },
  address: address(BEN_REPORT.wallet),
  signTransaction: sign,
  isCurrent: () => connected,
});
const wallet = benWallet();
let walletNow: AppWallet | undefined = wallet;
const walletListeners = new Set<() => void>();
const setWalletNow = (next: AppWallet | undefined) =>
  act(async () => {
    walletNow = next;
    for (const listener of walletListeners) listener();
  });
const reconnect = () => setWalletNow(benWallet());
let mint: string;
let symbol: string;
let connected: boolean;
const net = vi.hoisted(() => ({ swapsLive: true }));
let balance: bigint;
let balanceReads: number;
let listed: Pack[];
let building: Promise<void> | undefined;
let verdicts: () => unknown;
let page: Published | null;
let stored: PublicSessionView | undefined;
let opens: unknown[];
let unexpected: string[];
/** Runs while the Pack is reserved, before its payment is signed. */
let reserve: () => void;
/** What the quote taken at the press says, after the one the sheet showed: its spend, or the refusal it ends in. */
let atPress: bigint | Error | undefined;
const rip = { setStage: vi.fn(), expect: vi.fn(), deliver: vi.fn(), fail: vi.fn() };
const begin = vi.fn((..._: unknown[]) => rip);
const sent = vi.fn();
const quote = vi.fn();
/** What each swap handed to the wallet was built to spend. */
const built = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/Dialog", () => ({
  Dialog: ({ open, children, title }: { open: boolean; children: ReactNode; title: string }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({ begin }) }));
vi.mock("@/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: useSyncExternalStore(
      (listener) => {
        walletListeners.add(listener);
        return () => walletListeners.delete(listener);
      },
      () => walletNow,
    ),
    openConnect: vi.fn(),
  }),
}));
vi.mock("@/lib/chain", async (original) => ({
  ...(await original<typeof import("@/lib/chain")>()),
  rpc: {
    getSignatureStatuses: () => ({ send: async () => ({ value: [null] }) }),
    getBlockHeight: () => ({ send: async () => 1n }),
  },
  usdcBalance: async () => {
    balanceReads++;
    return balance;
  },
  sendAndConfirm: async () => {
    await sent();
    balance = 25_000_000n;
    return "sent";
  },
}));
/** Whether the swap fits beside the Pack's payment, as the fit read says it. */
const fit = vi.hoisted(() => ({ single: true }));
vi.mock("@/lib/packOneApproval", async (original) => ({
  ...(await original<typeof import("@/lib/packOneApproval")>()),
  fitPackSwap: async (_: unknown, quoteAt: (cap?: number) => Promise<unknown>) => ({
    quote: await quoteAt(fit.single ? 40 : undefined),
    single: fit.single,
  }),
  // The composed payment: the swap in front of the issued bytes, marked 9 so the wallet's request can be told apart.
  composer: () => async (issued: Uint8Array) => Uint8Array.of(9, ...issued),
}));
vi.mock("@/lib/rpcRetry", async (original) => ({
  ...(await original<typeof import("@/lib/rpcRetry")>()),
  withRetries: <T,>(read: () => Promise<T>) => read(),
}));
vi.mock("@/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("@/lib/tokenSwap")>()),
  swapsOn: () => net.swapsLive,
  quoteSwap: async ({ inputMint, short }: { inputMint: string; short: bigint }) => {
    await quote(inputMint, short);
    const fresh = quote.mock.calls.length > 1 ? atPress : undefined;
    if (fresh instanceof Error) throw fresh;
    return {
      mode: "ExactOut",
      // 0.17 SOL for the $12.20 gap, and in proportion for another gap.
      spendMax: fresh ?? (170_000_000n * short) / 12_200_000n,
      receiveMin: short,
      impact: 0,
      raw: {},
    };
  },
  swapTransaction: async (from: { spendMax: bigint }) => {
    built(from.spendMax);
    await building;
    return { transaction: new Uint8Array(65), lastValidBlockHeight: 42n };
  },
}));
const opened = (): PublicSessionView => ({
  id,
  kind: "public",
  state: "opened",
  wallet: wallet.address,
  destination: mint,
  source: "direct",
  packs: [code],
});
const soldOut = () => [{ ...pack, tiers: pack.tiers.map((t, i) => (i === 0 ? { ...t, stock: 0 } : t)) }];
const button = (words: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent.includes(words) && !b.disabled);
const wait = async (check: () => boolean) => {
  for (let n = 0; n < 80 && !check(); n++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  expect(check(), seen() ?? "").toBe(true);
};
const click = async (words: string) => {
  await wait(() => !!button(words));
  await act(async () => button(words)?.click());
};

const WAIT = { ...APPROVAL_WAIT };
const STEPS = { ...SHEET_WAIT };
/** Ana's phone puts her wallet app in front of the browser, or brings the browser back. */
const tabIs = (state: "hidden" | "visible") =>
  act(async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  });

let host: HTMLElement;
const seen = () => readFrom(host);
let root: Root | undefined;
const mount = async () => {
  root = createRoot(host);
  await act(async () => root?.render(<MintStore mint={mint} />));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  mint = SOL;
  symbol = "SOL";
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}`);
  // the two-approval path unless a test says the swap fits beside the Pack's payment
  fit.single = false;
  connected = true;
  walletName = "Ben";
  walletNow = wallet;
  net.swapsLive = true;
  balance = 12_800_000n;
  balanceReads = 0;
  building = undefined;
  listed = [pack];
  verdicts = () => BEN_REPORT;
  page = null;
  stored = undefined;
  opens = [];
  unexpected = [];
  reserve = () => {};
  atPress = undefined;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/purchases?")) return noPurchases(url);
    if (url === "/api/cc/generatePack") {
      reserve();
      return Response.json({ transaction: "Bw==", purchase: { id: "order" } });
    }
    if (url === "/api/purchases/cancel") return Response.json({});
    if (url === "/api/packs") return Response.json({ packs: listed });
    if (url === `/api/tokens/${mint}`)
      return Response.json({ mint, network: "mainnet", symbol, name: symbol, decimals: 9 });
    if (url.startsWith("/api/checkout/pages?"))
      return page ? Response.json(page) : new Response(null, { status: 404 });
    // A creator's page counts its visit.
    if (url === "/api/checkout/pages" && init?.method === "POST" && page) return Response.json({});
    if (url.startsWith("/api/tokens/appearance?") && page) return new Response(null, { status: 404 });
    if (url.startsWith("/api/tokens/verdicts?")) return Response.json(verdicts());
    if (url === "/api/checkout/sessions" && init?.method === "POST") {
      opens.push(JSON.parse(String(init.body)));
      stored = opened();
      return Response.json({ session: stored, secret: "secret" });
    }
    if (url === `/api/checkout/sessions/${id}`)
      return stored ? Response.json({ session: stored }) : new Response(null, { status: 404 });
    unexpected.push(url);
    return new Response(null, { status: 404 });
  });
});
afterEach(() => {
  Object.assign(APPROVAL_WAIT, WAIT);
  Object.assign(SHEET_WAIT, STEPS);
  vi.useRealTimers();
  expect(unexpected).toEqual([]);
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  checkoutSecrets.forget(id);
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("swaps SOL just once for a SOL Pack and asks for the Pack payment in USDC after a failed one, on the next visit too", async () => {
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  await click("Swap SOL");
  await wait(() => seen().includes("Pack payment failed."));
  expect(opens).toHaveLength(1);
  expect(quote.mock.calls).toEqual([
    [SOL, 12_200_000n],
    [SOL, 12_200_000n],
  ]);
  expect(sent).toHaveBeenCalledTimes(1);
  expect(sign).toHaveBeenCalledTimes(2);
  // The checkout rides in the address: the next visit resumes it with the swapped USDC.
  expect(new URLSearchParams(window.location.search).get("session")).toBe(id);
  act(() => root?.unmount());
  await mount();
  await click("Rip · $");
  await wait(() => sign.mock.calls.length === 3);
  expect(button("Swap SOL")).toBeUndefined();
  expect(sent).toHaveBeenCalledTimes(1);
  expect(opens).toHaveLength(1);
});

it("refreshes USDC when the saved swap resolves after returning", async () => {
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}&session=${id}`);
  checkoutSecrets.keep(id, "secret");
  stored = opened();
  await mount();
  await wait(() => !!button("Rip · $"));
  const key = checkoutInputRead(id).queryKey;
  await act(async () => {
    root?.client.setQueryData(key, "pending");
  });
  await click("Rip · $");
  await wait(() => seen().includes("Checking your last swap. No new payment is needed yet."));
  expect(button("Swap SOL")).toBeUndefined();
  const before = balanceReads;
  balance = 25_000_000n;
  await act(async () => {
    root?.client.setQueryData(key, "swapped");
  });
  await wait(() => balanceReads > before);
  await click("Rip · $");
  await wait(() => sign.mock.calls.length === 1);
  expect(button("Swap SOL")).toBeUndefined();
  expect(opens).toEqual([]);
});

it.each(["wallet", "price"])("stops before signing if the %s changes during reservation", async (change) => {
  balance = 25_000_000n;
  reserve = () => {
    if (change === "wallet") connected = false;
    else listed = [{ ...pack, price: pack.price + 1 }];
  };
  await mount();
  await click("Rip · $");
  await wait(() => begin.mock.calls.length === 1);
  if (change === "wallet") await wait(() => seen().includes("Reconnect the original wallet"));
  else {
    await wait(() => seen().includes(CHANGED));
  }
  expect(sign).not.toHaveBeenCalled();
});

function Choice({ sol = false }: { sol?: boolean }) {
  const pay = useTokenPay({
    purpose: "pack",
    wallet,
    swaps: true,
    rip: async () => false,
    checkout: sol ? { onlyMint: WSOL, outputSymbol: "SOL", check: vi.fn(), send: vi.fn() } : undefined,
  });
  return (
    <>
      <button type="button" onClick={() => pay.show(25000000n, { whole: false, prefer: "absent-mint" })}>
        Choose input
      </button>
      {pay.sheet}
    </>
  );
}

it("keeps the USDC gap when a community payment preference isn't held", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  root = createRoot(host);
  await act(async () => root?.render(<Choice />));
  await click("Choose input");
  await wait(() => !!button("TROLL"));
  expect(fetch.mock.calls.find(([url]) => String(url).includes("verdicts?"))?.[0]).not.toContain(
    "cover=whole",
  );
  fetch.mockRestore();
});

it.each([429, 503, 404])("a USDC rip does not depend on the token report (%i)", async (status) => {
  const request = fetch;
  const report = vi.fn(() => Response.json({ code: "BUSY", error: "Try again later." }, { status }));
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url === `/api/tokens/${mint}/packs` ? report() : request(url, init),
  );
  balance = 25_000_000n;
  await mount();
  await click("Rip · $");
  await wait(() => seen().includes("Pack payment failed."));
  expect(report).not.toHaveBeenCalled();
  expect(begin).toHaveBeenCalledTimes(1);
  expect(opens).toHaveLength(1);
  expect(seen()).not.toMatch(/check again|try again|can't be bought/i);
});

it("limits a SOL Pack to SOL and USDC even when Ben holds other tokens", async () => {
  await mount();
  await click("Rip · $");
  await wait(() => !!button("$40.00"));
  expect(seen()).not.toMatch(/TROLL|XORA/);
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  expect(seen()).not.toContain("Pick another token");
  expect(seen()).toContain("Two approvals: the swap, then the Pack.");
  expect(seen()).not.toMatch(/swap fee|slippage/i);
  await click("Back to payment options");
  expect(button("Swap SOL")).toBeUndefined();
  expect(sign).not.toHaveBeenCalled();
});

// Ben's sheet listed his tokens against the $12.20 gap. USDC that arrives to cover the Pack pays for it: Rip pays from
// it, and no swap is made for it.
it("stops a token payment whose USDC came to cover the Pack before the swap", async () => {
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  balance = 25_000_000n;
  await click("Swap SOL");
  await wait(() => seen().includes("balance changed"));
  expect(quote).toHaveBeenCalledTimes(1);
  expect(sign).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
});

it("says a sold-out Pack is sold out on Rip and opens nothing", async () => {
  listed = soldOut();
  await mount();
  await click("Rip · $");
  await wait(() => seen().includes("This Pack is sold out."));
  expect(opens).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("explains the SOL destination restriction before opening a checkout", async () => {
  mint = WSOL;
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}`);
  await mount();
  await click("Rip · $");
  await wait(() => seen().includes("SOL is not offered as a sale destination yet"));
  expect(button("Swap SOL")).toBeUndefined();
  expect(opens).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("opens a fresh direct checkout for the exact mint", async () => {
  mint = BONK;
  symbol = "BONK";
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}`);
  const [first, ...rest] = BEN_REPORT.tokens;
  verdicts = () => ({ ...BEN_REPORT, tokens: [{ ...first, mint: BONK, symbol: "BONK" }, ...rest] });
  await mount();
  await click("Rip · $");
  await wait(() => !!button("$40.00"));
  expect(opens).toEqual([{ destination: BONK, wallet: wallet.address, source: "direct" }]);
  expect(seen()).not.toMatch(/TROLL|XORA/);
});

// Ben's sheet showed 0.17 SOL for the $12.20 gap. Every press takes a fresh quote, and the price has moved by then.
const toTheSwap = async () => {
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
};

it.each([
  ["one unit", 170_000_001n],
  ["1%", 171_700_000n],
  ["3%", 175_100_000n],
  ["less", 150_000_000n],
])("a quote that moved by %s before the press goes to the wallet on the new quote", async (_, spend) => {
  atPress = spend;
  await toTheSwap();
  await click("Swap SOL");
  await wait(() => sign.mock.calls.length > 0);
  expect(quote).toHaveBeenCalledTimes(2);
  expect(built.mock.calls).toEqual([[spend]]);
  expect(seen()).not.toMatch(/quote changed|fresh quote/i);
});

it("three presses in a row reach the wallet while the price keeps moving", async () => {
  const declined = () => Object.assign(new Error("User rejected the request."), { code: 4001 });
  for (const [n, spend] of [170_900_000n, 169_200_000n, 172_000_000n].entries()) {
    sign.mockRejectedValueOnce(declined());
    await mount();
    await click("Rip · $");
    await click("$40.00");
    await wait(() => !!button("Swap SOL"));
    atPress = spend;
    await click("Swap SOL");
    await wait(() => sign.mock.calls.length === n + 1);
    await wait(() => seen().includes("You declined in your wallet"));
    await act(async () => root?.unmount());
  }
});

// Ben spends ten cents of his USDC between the sheet and the press: the gap is $12.30 now, and the swap covers that.
it("USDC that moved before the press is covered by the fresh quote, never a reason to stop", async () => {
  await toTheSwap();
  balance = 12_700_000n;
  await click("Swap SOL");
  await wait(() => sent.mock.calls.length > 0);
  expect(quote.mock.calls.map(([, short]) => short)).toEqual([12_200_000n, 12_300_000n]);
  expect(seen()).not.toMatch(/balance changed/i);
});

it("asks Ben's wallet once, for the swap and the Pack together, in any browser where the swap fits", async () => {
  fit.single = true;
  await toTheSwap();
  expect(host.textContent).toContain(
    "One approval: the swap and the Pack go together. If either fails, neither happens.",
  );
  expect(host.textContent).not.toMatch(/on trial/);
  expect(host.textContent).not.toContain("Two approvals");
  sign.mockRejectedValueOnce(Object.assign(new Error("User rejected the request."), { code: 4001 }));
  await click("Swap SOL");
  await wait(() => sign.mock.calls.length === 1);
  // the one request is the composed payment built around the reserved Pack's own; no swap was built or sent apart
  expect(Array.from(sign.mock.calls[0]?.[0] ?? [])).toEqual([9, 7]);
  expect(built).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
});

// Ben's first Rip opens his checkout, and the page reads it again while the sheet appears: the sheet pays with the page
// as it is when he presses, not as it was while that read was out.
it.each([
  ["two approvals", false],
  ["one approval", true],
])(
  "asks for the Pack payment after a swap whose sheet opened while the new checkout was read (%s)",
  async (_, single) => {
    fit.single = single;
    const reading = Promise.withResolvers<void>();
    const request = fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === `/api/checkout/sessions/${id}`) await reading.promise;
      return request(url, init);
    });
    if (single)
      sign.mockRejectedValueOnce(Object.assign(new Error("User rejected the request."), { code: 4001 }));
    await mount();
    await click("Rip · $");
    await wait(() => !!button("$40.00"));
    await act(async () => reading.resolve());
    await click("$40.00");
    await click("Swap SOL");
    if (single) {
      await wait(() => sign.mock.calls.length === 1);
      expect(Array.from(sign.mock.calls[0]?.[0] ?? [])).toEqual([9, 7]);
      expect(sent).not.toHaveBeenCalled();
    } else {
      await wait(() => sign.mock.calls.length === 2);
      expect(sent).toHaveBeenCalledTimes(1);
      // The Pack payment was asked of the wallet; this fixture's wallet then fails it, and the page says so.
      expect(Array.from(sign.mock.calls[1]?.[0] ?? [])).toEqual([7]);
      await wait(() => seen().includes("Pack payment failed."));
    }
    expect(opens).toHaveLength(1);
  },
);

it("keeps two approvals, and says so, when the swap does not fit beside the Pack", async () => {
  fit.single = false;
  await toTheSwap();
  expect(host.textContent).toContain("Two approvals: the swap, then the Pack.");
  await click("Swap SOL");
  await wait(() => sent.mock.calls.length > 0);
  expect(built).toHaveBeenCalledTimes(1);
  expect(sign.mock.calls[0]?.[0]).toHaveLength(65);
});

it("a signed swap is not sent when the USDC it was sized for fell while the wallet was asked", async () => {
  await toTheSwap();
  sign.mockImplementationOnce(async (transaction: Uint8Array) => {
    balance = 12_000_000n;
    return transaction;
  });
  await click("Swap SOL");
  await wait(() => seen().includes("balance changed"));
  expect(sent).not.toHaveBeenCalled();
});

it("a quote that spends much more of the token is shown in place and goes to the wallet on the next press", async () => {
  atPress = 180_000_000n;
  await toTheSwap();
  expect(seen()).toContain("0.17");
  await click("Swap SOL");
  await wait(() => seen().includes("0.18"));
  expect(seen()).toContain("The price moved");
  expect(sign).not.toHaveBeenCalled();
  await click("Swap SOL");
  await wait(() => sign.mock.calls.length > 0);
});

it.each([
  ["too little of the token now", () => new SwapShort(600_000_000n), "this swap needs 0.0459"],
  ["no route", () => new SwapRefused(NO_ROUTE), "No swap route"],
])("a fresh quote that is not sound says why and keeps Ben in the sheet: %s", async (_, refusal, words) => {
  atPress = refusal();
  await toTheSwap();
  await click("Swap SOL");
  await wait(() => seen().includes(words));
  expect(seen()).not.toMatch(/quote changed|fresh quote/i);
  expect(sign).not.toHaveBeenCalled();
  // The same sheet, the same payment: the price comes back and the next quote pays.
  atPress = undefined;
  await click("Try again");
  await click("Swap SOL");
  await wait(() => sign.mock.calls.length > 0);
});

it("hands the shelf's seal to the opening and rechecks every pullable tier before signing", async () => {
  balance = 32_000_000n;
  reserve = () => {
    listed = soldOut();
  };
  await mount();
  await wait(() => !!host.querySelector(".selected .pack-face svg path"));
  const sealPath = host.querySelector(".selected .pack-face svg path")?.getAttribute("d");
  expect(sealPath).toBe(NEUTRAL_SEAL);
  await click("Rip · $");
  await wait(() => seen().includes(CHANGED));
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ code }),
    expect.objectContaining({ sealPath }),
  );
  expect(sign).not.toHaveBeenCalled();
});

it("hands the opening the community name and neutral seal when neither creator nor token has a logo", async () => {
  balance = 32_000_000n;
  page = club();
  await mount();
  await click("Rip · $");
  await wait(() => begin.mock.calls.length > 0);
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ code }),
    expect.objectContaining({ sealImage: undefined, sealPath: NEUTRAL_SEAL, sealName: "Solana Club" }),
  );
});
function club(): Published {
  return {
    id: "page",
    revision: 1,
    draft: {
      mint,
      title: "Solana Club",
      intro: "",
      social: "",
      logo: "",
      wrapper: "",
      background: "",
      color: "#5fae84",
      ground: "",
      finish: "Classic",
      packs: [code],
      prefer: "",
    },
  };
}

it.each(["confirmed", "failed", "unknown"])(
  "shows the swap result when its Pack disappears during confirmation (%s)",
  async (outcome) => {
    const held = Promise.withResolvers<void>();
    sent.mockImplementationOnce(() => held.promise);
    const reserved = vi.fn();
    reserve = reserved;
    await mount();
    await click("Rip · $");
    await click("$40.00");
    await click("Swap SOL");
    await wait(() => sent.mock.calls.length === 1);
    const confirming = "Swapping into USDC.";
    await wait(() => seen().includes(confirming));
    listed = [{ ...pack, code: "other_25", name: "Other Pack" }];
    await act(async () => {
      await root?.client.invalidateQueries({ queryKey: ["packs"] });
    });
    await wait(() => host.querySelector(".pack-title")?.textContent === "Other Pack");
    expect.soft(seen()).toContain(confirming);
    expect.soft(button("Rip · $")).toBeUndefined();
    await act(async () => {
      if (outcome === "confirmed") held.resolve();
      else held.reject(outcome === "failed" ? new NotSent("failed") : new Error("lost response"));
    });
    const message =
      outcome === "confirmed"
        ? "Your swap went through. No Pack was bought."
        : outcome === "failed"
          ? SWAP_FAILED
          : SWAP_UNKNOWN;
    await wait(() => !!host.querySelector(".token-pay")?.textContent?.includes(message));
    expect(reserved).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
    expect(sign).toHaveBeenCalledTimes(1);
    await click("Close");
    expect(host.querySelector(".token-pay")).toBeNull();
  },
);

it("stops preparing before wallet approval if the Pack disappears", async () => {
  const held = Promise.withResolvers<void>();
  building = held.promise;
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => quote.mock.calls.length === 2);
  listed = [{ ...pack, code: "other_25", name: "Other Pack" }];
  await act(async () => {
    await root?.client.invalidateQueries({ queryKey: ["packs"] });
  });
  await wait(() => host.querySelector(".pack-title")?.textContent === "Other Pack");
  expect(host.querySelector(".token-pay")).toBeNull();
  await act(async () => held.resolve());
  expect(sign).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
});
it("keeps an uncertain result visible even when the last Pack disappears", async () => {
  const held = Promise.withResolvers<void>();
  sent.mockImplementationOnce(() => held.promise);
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sent.mock.calls.length === 1);
  listed = [];
  await act(async () => {
    await root?.client.invalidateQueries({ queryKey: ["packs"] });
  });
  await wait(() => seen().includes("That Pack is no longer on this page."));
  await act(async () => held.reject(new Error("lost response")));
  await wait(() => seen().includes(SWAP_UNKNOWN));
  expect(sign).toHaveBeenCalledTimes(1);
});

const bigger = { ...pack, code: "other_50", name: "Other Pack", price: 50 };
async function catalogue(packs: Pack[]) {
  listed = packs;
  await act(async () => {
    await root?.client.invalidateQueries({ queryKey: ["packs"] });
  });
  await wait(() => host.querySelector(".pack-title")?.textContent === packs[0].name);
}
async function approve() {
  await click("Rip · $");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sign.mock.calls.length === 1);
}
it("allows a fresh Rip after a decline when the Pack left and returned during approval", async () => {
  const approval = Promise.withResolvers<Uint8Array>();
  sign.mockImplementationOnce(() => approval.promise);
  await mount();
  await approve();
  await catalogue([bigger]);
  await catalogue([pack]);
  await act(async () => approval.reject(Object.assign(new Error("User rejected"), { code: 4001 })));
  await wait(() => seen().includes("You declined"));
  expect(button("Rip · $")).toBeUndefined();
  await click("Close");
  await click("Rip · $");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => sent.mock.calls.length === 1);
  await wait(() => seen().includes("Pack payment failed."));
});
it.each([
  ["the swap", 1],
  ["the Pack payment", 2],
])(
  "lets Ana leave when her wallet app never answers %s, sends nothing, and takes a fresh Rip",
  async (_, asks) => {
    walletName = MOBILE_WALLET_NAME;
    APPROVAL_WAIT.afterReturnMs = 40;
    if (asks === 2) sign.mockImplementationOnce(async (transaction: Uint8Array) => transaction);
    sign.mockImplementationOnce(() => new Promise(() => {}));
    await mount();
    await click("Rip · $");
    await click("$40.00");
    await click("Swap SOL");
    await wait(() => sign.mock.calls.length === asks);
    await tabIs("hidden");
    await tabIs("visible");
    await wait(() => seen().includes("Your wallet did not answer."));
    expect(sent).toHaveBeenCalledTimes(asks - 1);
    await click("Close");
    await wait(() => !host.querySelector(".token-pay"));
    await click("Rip · $");
    // An unanswered swap sent nothing, so she is offered her tokens again; a confirmed one left USDC that pays.
    if (asks === 1) await wait(() => !!host.querySelector(".token-pay"));
    else {
      await wait(() => sign.mock.calls.length === 3);
      expect(host.querySelector(".token-pay")).toBeNull();
      expect(sent).toHaveBeenCalledTimes(1);
    }
  },
);

it("lets Ana leave a swap that cannot be prepared in time, with nothing asked of her wallet", async () => {
  SHEET_WAIT.preparingMs = 40;
  building = new Promise(() => {});
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => seen().includes(SWAP_SLOW));
  expect(sign).not.toHaveBeenCalled();
  await click("Close");
  await wait(() => !host.querySelector(".token-pay"));
});

it("lets Ana leave a swap that is not confirmed in time, and never offers another over it", async () => {
  SHEET_WAIT.confirmingMs = 40;
  sent.mockImplementationOnce(() => new Promise(() => {}));
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await click("Swap SOL");
  await wait(() => seen().includes(SWAP_UNKNOWN));
  expect(sign).toHaveBeenCalledTimes(1);
  await click("Close");
  await click("Rip · $");
  await wait(() => /Check(ing)? your (last|previous) swap/.test(seen()));
  expect(host.querySelector(".token-pay")).toBeNull();
});

const sheetText = () => host.querySelector(".token-pay")?.textContent ?? "";
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

it.each([
  ["failed", SWAP_SLOW],
  ["unknown", SWAP_UNKNOWN],
] as const)(
  "keeps a %s swap's result on screen when Ben's wallet reconnects, and Close ends it",
  async (outcome, words) => {
    if (outcome === "failed") {
      SHEET_WAIT.preparingMs = 40;
      building = new Promise(() => {});
    } else {
      SHEET_WAIT.confirmingMs = 40;
      sent.mockImplementationOnce(() => new Promise(() => {}));
    }
    await toTheSwap();
    await click("Swap SOL");
    await wait(() => sheetText().includes(words));
    await reconnect();
    await settle();
    expect(sheetText()).toContain(words);
    expect(button("Swap SOL")).toBeUndefined();
    await click("Close");
    await wait(() => !host.querySelector(".token-pay"));
  },
);

it.each([
  ["after its result", "before"],
  ["while the swap is prepared, two approvals", "during"],
  ["while the swap is prepared, one approval", "single"],
] as const)(
  "a press on an attempt that ended %s ends on a screen Ben can close, with nothing asked",
  async (_, when) => {
    const payments = attempts.ripPayments();
    const shared = vi.spyOn(attempts, "ripPayments").mockReturnValue(payments);
    onTestFinished(() => shared.mockRestore());
    if (when === "single") fit.single = true;
    const held = Promise.withResolvers<void>();
    if (when === "during") building = held.promise;
    await toTheSwap();
    if (when === "single") quote.mockImplementationOnce(() => held.promise);
    const end = () => act(async () => payments.current()?.finish());
    if (when === "before") await end();
    await click("Swap SOL");
    if (when !== "before") {
      await wait(() => (when === "single" ? quote.mock.calls.length === 2 : built.mock.calls.length === 1));
      await end();
      await act(async () => held.resolve());
    }
    await wait(() => sheetText().includes(CHANGED));
    expect(sign).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
    await click("Close");
    await wait(() => !host.querySelector(".token-pay"));
  },
);

it("offers the $25 gap for a $50 Pack without losing the earlier swap", async () => {
  const confirmation = Promise.withResolvers<void>();
  sent.mockImplementationOnce(() => confirmation.promise);
  await mount();
  await approve();
  await wait(() => sent.mock.calls.length === 1);
  await catalogue([bigger]);
  await act(async () => confirmation.resolve());
  await click("Close");
  await wait(() => root?.client.getQueryData(checkoutInputRead(id).queryKey) === "swapped");
  const next = "b".repeat(32);
  const request = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/checkout/sessions" && init?.method === "POST") {
      stored = { ...opened(), id: next, packs: [bigger.code] };
      return Response.json({ session: stored, secret: "second" });
    }
    if (url === `/api/checkout/sessions/${next}`) return Response.json({ session: stored });
    return request(url, init);
  });
  verdicts = () => ({ ...BEN_REPORT, due: "50000000", short: "25000000", gap: "$25.00" });
  await click("Rip · $50");
  await wait(() => !!button("$40.00"));
  expect(host.querySelector(".tp-gap-figure")?.textContent).toBe("$25.00");
  expect(seen()).toContain("You need $25 more USDC.");
  expect(new URLSearchParams(window.location.search).get("session")).toBe(next);
  expect(root?.client.getQueryData(checkoutInputRead(id).queryKey)).toBe("swapped");
  expect(sent).toHaveBeenCalledTimes(1);
});
it("keeps the approval and result across a creator revision", async () => {
  page = club();
  const approval = Promise.withResolvers<Uint8Array>();
  sign.mockImplementationOnce(() => approval.promise);
  const confirmation = Promise.withResolvers<void>();
  sent.mockImplementationOnce(() => confirmation.promise);
  await mount();
  await approve();
  page = { ...page, revision: 2, draft: { ...page.draft, color: "#123456" } };
  await act(async () => {
    root?.client.setQueryData(publicPageRead(mint).queryKey, page);
  });
  await wait(
    () =>
      host.querySelector<HTMLElement>(".mint-store")?.style.getPropertyValue("--token-accent") === "#123456",
  );
  expect.soft(seen()).toContain("Approve the swap");
  expect.soft(button("Rip · $")).toBeUndefined();
  await act(async () => approval.resolve(new Uint8Array(65)));
  await wait(() => sent.mock.calls.length === 1);
  await act(async () => confirmation.reject(new Error("lost response")));
  await wait(() => seen().includes(SWAP_UNKNOWN));
  await click("Close");
  expect(host.querySelector(".token-pay")).toBeNull();
});

it.each([
  [0n, "This wallet has no USDC or BRS"],
  [12_800_000n, "This wallet needs $12.20 more USDC, or BRS"],
] as const)(
  "shows how to fund a BRS Pack with %s USDC base units and only SOL to swap",
  async (held, title) => {
    mint = BONK;
    symbol = "$BRS";
    balance = held;
    window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}`);
    verdicts = () => ({
      ...BEN_REPORT,
      usdcHeld: String(held),
      short: String(25_000_000n - held),
      tokens: [BEN_REPORT.tokens[0]],
    });
    await mount();
    for (let i = 0; i < 2; i++) {
      await click("Rip · $");
      await wait(() => !!host.querySelector(".token-pay .actions"));
      const sheet = host.querySelector(".token-pay");
      expect(sheet?.parentElement?.getAttribute("aria-label")).toBe(title);
      expect(sheet?.querySelector("p")?.textContent).toBe(
        "A $25 Pack is paid in USDC, or in BRS. Add either to this wallet then press Rip again.",
      );
      expect(sheet?.querySelector(".error,[role=alert]")).toBeNull();
      expect([...host.querySelectorAll(".token-pay button")].map((b) => b.textContent)).toEqual(["Close"]);
      await click("Close");
      await wait(() => !!button("Rip · $"));
    }
    expect(sign).not.toHaveBeenCalled();
    expect(quote).not.toHaveBeenCalled();
  },
);
it("keeps the existing reason when the page token is held but cannot pay", async () => {
  mint = "XORA-mint";
  symbol = "XORA";
  verdicts = () => ({ ...BEN_REPORT, incomplete: true });
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}`);
  await mount();
  await click("Rip · $");
  await wait(() => seen().includes("It is frozen in your wallet"));
  expect(seen()).not.toContain("TROLL");
  expect(sign).not.toHaveBeenCalled();
});
it("pays directly with enough USDC even when the page token is absent", async () => {
  mint = BONK;
  symbol = "BRS";
  balance = 25_000_000n;
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}`);
  const read = vi.fn(() => BEN_REPORT);
  verdicts = read;
  await mount();
  await click("Rip · $");
  await wait(() => sign.mock.calls.length === 1);
  expect(read).not.toHaveBeenCalled();
  expect(host.querySelector(".token-pay")).toBeNull();
  expect(sign.mock.calls[0]?.[0][0]).toBe(7);
});

it.each([{ notListed: 1 }, { incomplete: true }, { incomplete: undefined }])(
  "asks for the page mint and offers retry if the holdings are incomplete %j",
  async (partial) => {
    mint = BONK;
    symbol = "BONK";
    window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}`);
    verdicts = () => ({ ...BEN_REPORT, ...partial });
    const read = vi.spyOn(globalThis, "fetch");
    await mount();
    await click("Rip · $");
    await wait(() => !!host.querySelector(".token-pay .actions"));
    expect(seen()).toContain("tokens can't be read");
    expect(read.mock.calls.find(([url]) => String(url).includes("verdicts?"))?.[0]).toContain(`mint=${mint}`);
    verdicts = () => ({ ...BEN_REPORT, incomplete: false });
    await click("Try again");
    await wait(() => seen().includes("Add either"));
    await click("Close");
  },
);

it("says too little SOL when the wallet holds only the reserve", async () => {
  verdicts = () => ({ ...BEN_REPORT, usdcHeld: "0", short: "25000000", tokens: [], solReserved: true });
  root = createRoot(host);
  await act(async () => root?.render(<Choice sol />));
  await click("Choose input");
  await wait(() => !!host.querySelector(".token-pay .actions"));
  const sheet = host.querySelector(".token-pay");
  expect(sheet?.parentElement?.getAttribute("aria-label")).toBe("This wallet has no USDC and too little SOL");
  expect(sheet?.textContent).toBe(
    "A $25 Pack is paid in USDC, or in SOL. Add either to this wallet then press Rip again.Close",
  );
  await click("Close");
});

it("keeps a published design quiet on screen when a background re-read fails and ignores window focus", async () => {
  page = club();
  const request = fetch;
  let pageReads = 0;
  let pageFails = false;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/checkout/pages?")) {
      pageReads++;
      if (pageFails) return new Response(null, { status: 503 });
    }
    return request(url, init);
  });
  await mount();
  await wait(() => !!button("Rip · $"));
  const beforeFocus = pageReads;
  pageFails = true;
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await settle();
  expect(pageReads).toBe(beforeFocus);
  await act(async () => {
    await root?.client.refetchQueries({ queryKey: publicPageRead(mint).queryKey });
  });
  expect(pageReads).toBe(beforeFocus + 1);
  expect(toastsShown()).toEqual([]);
  expect(seen()).not.toContain("Showing the last published design");
  expect(seen()).not.toContain("Retry refresh");
  expect(host.querySelector<HTMLElement>(".mint-store")?.style.getPropertyValue("--token-accent")).toBe(
    "#5fae84",
  );
});

it.each([
  ["USDC payment", "usdc"],
  ["one-approval swap", "single"],
] as const)(
  "ends with Rip ready and no endless spinner when switching wallets during %s",
  async (_, mode) => {
    if (mode === "usdc") balance = 25_000_000n;
    else fit.single = true;
    sign.mockImplementationOnce(() => new Promise(() => {}));
    await mount();
    if (mode === "usdc") {
      await click("Rip · $");
    } else {
      await click("Rip · $");
      await click("$40.00");
      await wait(() => !!button("Swap SOL"));
      await click("Swap SOL");
    }
    await wait(() => sign.mock.calls.length === 1);
    expect(host.querySelector("button.rip")?.getAttribute("aria-busy")).toBe("true");
    // Disconnect the first wallet, then connect a different wallet.
    await setWalletNow(undefined);
    const solflareSign = vi.fn(async (tx: Uint8Array) => tx);
    await setWalletNow({
      name: "Solflare",
      address: address("11111111111111111111111111111112"),
      signTransaction: solflareSign,
      isCurrent: () => true,
    });
    await wait(
      () => !!button("Rip · $") && host.querySelector("button.rip")?.getAttribute("aria-busy") !== "true",
    );
    expect(host.querySelector(".token-pay")).toBeNull();
    expect(toastsShown()).toEqual([]);
  },
);

it("shows only the decline words when declining in the wallet, with no design warning", async () => {
  page = club();
  balance = 25_000_000n;
  const request = fetch;
  let pageFails = false;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/checkout/pages?") && pageFails) return new Response(null, { status: 503 });
    return request(url, init);
  });
  sign.mockImplementationOnce(async () => {
    pageFails = true;
    // Wallet popup closes and returns focus to the page as the decline arrives.
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    throw Object.assign(new Error("User rejected the request."), { code: 4001 });
  });
  await mount();
  await click("Rip · $");
  await wait(() => seen().includes("You declined in your wallet."));
  await settle();
  expect(toastsShown()).toEqual([{ kind: "warning", text: "You declined in your wallet." }]);
  expect(seen()).not.toContain("Showing the last published design");
  expect(seen()).not.toContain("Retry refresh");
});

it("drops a late signature after switching wallets in the page, submits nothing, and cancels the reservation once", async () => {
  balance = 25_000_000n;
  const pendingSign = Promise.withResolvers<Uint8Array>();
  sign.mockImplementationOnce(() => pendingSign.promise);
  let submits = 0;
  let cancels = 0;
  const request = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/cc/submitTransaction") {
      submits++;
      return Response.json({ signature: "late" });
    }
    if (url === "/api/purchases/cancel") {
      cancels++;
      return Response.json({});
    }
    return request(url, init);
  });
  await mount();
  await click("Rip · $");
  await wait(() => sign.mock.calls.length === 1);
  await setWalletNow(undefined);
  await setWalletNow({
    name: "Solflare",
    address: address("11111111111111111111111111111112"),
    signTransaction: vi.fn(async (tx: Uint8Array) => tx),
    isCurrent: () => true,
  });
  await wait(
    () => !!button("Rip · $") && host.querySelector("button.rip")?.getAttribute("aria-busy") !== "true",
  );
  // The old wallet's popup resolves after the switch.
  await act(async () => {
    pendingSign.resolve(new Uint8Array([7]));
  });
  await settle();
  expect(submits).toBe(0);
  expect(cancels).toBe(1);
});

it("drops a late signature when a wallet-standard change event switches accounts, submits nothing, and cancels once", async () => {
  balance = 25_000_000n;
  const pendingSign = Promise.withResolvers<Uint8Array>();
  let signCalls = 0;
  const listeners = new Set<() => void>();
  const account: WalletAccount = {
    address: BEN_REPORT.wallet,
    publicKey: new Uint8Array(32),
    chains: ["solana:devnet"],
    features: [],
  };
  let accounts: WalletAccount[] = [account];
  const adapter = {
    version: "1.0.0",
    name: "Jupiter",
    icon: "data:image/svg+xml;base64,AAA",
    chains: ["solana:devnet"],
    get accounts() {
      return accounts;
    },
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => ({ accounts }),
      },
      "standard:events": {
        version: "1.0.0",
        on: (event: string, listener: () => void) => {
          if (event === "change") listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: [0],
        signTransaction: async () => {
          signCalls++;
          return [{ signedTransaction: await pendingSign.promise }];
        },
      },
    },
  } as unknown as Wallet;
  walletNow = await connectStandardWallet(adapter);
  let submits = 0;
  let cancels = 0;
  const request = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/cc/submitTransaction") {
      submits++;
      return Response.json({ signature: "late" });
    }
    if (url === "/api/purchases/cancel") {
      cancels++;
      return Response.json({});
    }
    return request(url, init);
  });
  await mount();
  await click("Rip · $");
  await wait(() => signCalls === 1);
  // Switch account inside the wallet extension via standard:events "change".
  accounts = [{ ...account, address: "11111111111111111111111111111112" }];
  for (const listener of listeners) listener();
  await wait(
    () => !!button("Rip · $") && host.querySelector("button.rip")?.getAttribute("aria-busy") !== "true",
  );
  await act(async () => {
    pendingSign.resolve(new Uint8Array([7]));
  });
  await settle();
  expect(submits).toBe(0);
  expect(cancels).toBe(1);
});

it.each(["open", "reserve"] as const)(
  "re-reads the published design when checkout answers PAGE_CHANGED on %s",
  async (step) => {
    page = club();
    balance = 25_000_000n;
    const updated = { ...page, revision: 2, draft: { ...page.draft, color: "#123456" } };
    const request = fetch;
    let pageReads = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/checkout/pages?")) {
        pageReads++;
        return Response.json(pageReads === 1 ? page : updated);
      }
      if (step === "open" && url === "/api/checkout/sessions" && init?.method === "POST")
        return Response.json(
          {
            code: "PAGE_CHANGED",
            error: "This community page changed or is unavailable. Open its link again.",
          },
          { status: 409 },
        );
      if (step === "reserve" && url === "/api/cc/generatePack")
        return Response.json(
          {
            code: "PAGE_CHANGED",
            error: "This community page changed or is unavailable. Open its link again.",
          },
          { status: 409 },
        );
      return request(url, init);
    });
    await mount();
    await wait(
      () =>
        host.querySelector<HTMLElement>(".mint-store")?.style.getPropertyValue("--token-accent") ===
        "#5fae84",
    );
    await click("Rip · $");
    await wait(
      () =>
        host.querySelector<HTMLElement>(".mint-store")?.style.getPropertyValue("--token-accent") ===
        "#123456",
    );
    expect(pageReads).toBe(2);
    expect(sign).not.toHaveBeenCalled();
  },
);
