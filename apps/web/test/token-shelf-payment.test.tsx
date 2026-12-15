// @vitest-environment happy-dom

import { address } from "@solana/kit";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTokenPay } from "@/components/TokenPaySheet";
import { MintStore } from "@/components/tokens/MintStore";
import { CHANGED } from "@/lib/checkout/payment";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import { checkoutInputRead } from "@/lib/data/checkout";
import type { Pack } from "@/lib/packs";
import { NEUTRAL_SEAL } from "@/lib/tokenMedallion";
import type { Published } from "@/lib/tokenPack/community";
import type { AppWallet } from "@/lib/wallet/types";
import homePacks from "./fixtures/home/packs.json";
import { BEN_REPORT } from "./fixtures/token-pay";
import { createRoot, type Root } from "./helpers/dataRoot";

// The token page's shelf runs the token checkout: these are its payment rules, from Rip to signing.
const pack = (homePacks.packs as Pack[]).find((p) => p.code === "eionepiece_25");
if (!pack) throw new Error("The home fixtures need the $25 One Piece Pack");
const { code } = pack;
const id = "a".repeat(32);
// Ben's wallet from the token-pay fixtures holds SOL ("SOL-mint"), TROLL and XORA, and 12.80 USDC.
const SOL = "SOL-mint";
const WSOL = "So11111111111111111111111111111111111111112";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const sign = vi.fn(async (transaction: Uint8Array) => transaction);
const wallet = {
  name: "Ben",
  address: address(BEN_REPORT.wallet),
  signTransaction: sign,
  isCurrent: () => connected,
};
let mint: string;
let symbol: string;
let connected: boolean;
let limited: boolean;
let swapsLive: boolean;
let balance: bigint;
let balanceReads: number;
let reportReads: number;
/** The Packs Kasor lists: a test may change them while a payment is reserved. */
let listed: Pack[];
/** The token's Pack report, as the server answers it (or a whole Response). */
let report: () => unknown;
let verdicts: () => unknown;
let page: Published | null;
let stored: PublicSessionView | undefined;
let opens: unknown[];
let unexpected: string[];
/** Runs while the Pack is reserved, before its payment is signed. */
let reserve: () => void;
/** The quote's spend moves after the first quote: the route changed under the sheet. */
let quoteMoves: boolean;
const rip = { setStage: vi.fn(), expect: vi.fn(), deliver: vi.fn(), fail: vi.fn() };
const begin = vi.fn((..._: unknown[]) => rip);
const sent = vi.fn();
const quote = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/Dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
}));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({ begin }) }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet, openConnect: vi.fn() }) }));
vi.mock("@/lib/chain", async (original) => ({
  ...(await original<typeof import("@/lib/chain")>()),
  usdcBalance: async () => {
    balanceReads++;
    return balance;
  },
  sendAndConfirm: async () => {
    sent();
    balance = 25_000_000n;
    return "sent";
  },
}));
vi.mock("@/lib/rpcRetry", async (original) => ({
  ...(await original<typeof import("@/lib/rpcRetry")>()),
  withRetries: <T,>(read: () => Promise<T>) => read(),
}));
vi.mock("@/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("@/lib/tokenSwap")>()),
  swapsOn: () => true,
  quoteSwap: async ({ inputMint }: { inputMint: string }) => {
    quote(inputMint);
    return {
      mode: "ExactOut",
      spendMax: quoteMoves && quote.mock.calls.length > 1 ? 180_000_000n : 170_000_000n,
      receiveMin: 12_200_000n,
      impact: 0,
      raw: {},
    };
  },
  swapTransaction: async () => ({ transaction: new Uint8Array(65), lastValidBlockHeight: 42n }),
}));
vi.mock("@/lib/flow", async (original) => ({
  ...(await original<typeof import("@/lib/flow")>()),
  ripPack: async (payer: AppWallet) => {
    reserve();
    await payer.signTransaction(new Uint8Array([7]));
    throw new Error("Pack payment failed.");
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
const ownReport = () => ({
  token: { mint, symbol },
  checkedAt: Date.now(),
  swapsLive,
  packs: [
    {
      ...pack,
      franchise: pack.category.label,
      eligibility: limited
        ? { state: "limited", reason: "Large sales cannot swap" }
        : { state: "available", reason: "" },
    },
  ],
});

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
/** Under fake timers: lets the page's reads and renders run for `ms`. */
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

let host: HTMLElement;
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
  window.history.replaceState(null, "", `/?token=${mint}&pack=${code}`);
  connected = true;
  limited = false;
  swapsLive = true;
  balance = 12_800_000n;
  balanceReads = 0;
  reportReads = 0;
  listed = [pack];
  report = ownReport;
  verdicts = () => BEN_REPORT;
  page = null;
  stored = undefined;
  opens = [];
  unexpected = [];
  reserve = () => {};
  quoteMoves = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/packs") return Response.json({ packs: listed });
    if (url === `/api/tokens/${mint}`)
      return Response.json({ mint, network: "mainnet", symbol, name: symbol, decimals: 9 });
    if (url.startsWith("/api/checkout/pages?"))
      return page ? Response.json(page) : new Response(null, { status: 404 });
    // A creator's page counts its visit.
    if (url === "/api/checkout/pages" && init?.method === "POST" && page) return Response.json({});
    if (url.startsWith("/api/tokens/appearance?") && page) return new Response(null, { status: 404 });
    if (url === `/api/tokens/${mint}/packs`) {
      reportReads++;
      const answer = report();
      return answer instanceof Response ? answer : Response.json(answer);
    }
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

it("swaps SOL just once for a SOL Pack and pays in USDC after a failed payment, on the next visit too", async () => {
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  await click("Swap SOL");
  await wait(() => host.textContent.includes("Pack payment failed."));
  expect(opens).toHaveLength(1);
  expect(quote.mock.calls).toEqual([[SOL], [SOL]]);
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
  window.history.replaceState(null, "", `/?token=${mint}&pack=${code}&session=${id}`);
  checkoutSecrets.keep(id, "secret");
  stored = opened();
  await mount();
  await wait(() => !!button("Rip · $"));
  const key = checkoutInputRead(id).queryKey;
  await act(async () => {
    root?.client.setQueryData(key, "pending");
  });
  await click("Rip · $");
  await wait(() => host.textContent.includes("Checking your last swap. No new payment is needed yet."));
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

it.each(["wallet", "eligibility"])(
  "stops before signing if the %s changes during reservation",
  async (change) => {
    balance = 25_000_000n;
    reserve = () => {
      if (change === "wallet") connected = false;
      else limited = true;
    };
    await mount();
    await click("Rip · $");
    await wait(() => begin.mock.calls.length === 1);
    if (change === "wallet") await wait(() => host.textContent.includes("Reconnect the original wallet"));
    else {
      await wait(() => host.textContent.includes(CHANGED));
      await wait(() => host.textContent.includes("Large sales cannot swap"));
    }
    expect(sign).not.toHaveBeenCalled();
  },
);

function Choice() {
  const pay = useTokenPay({
    purpose: "pack",
    wallet,
    swaps: true,
    rip: async () => false,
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

it.each([429, 503])(
  "rips again after a %i interrupted the Pack check and the next check passed",
  async (status) => {
    let offline = false;
    report = () =>
      offline ? Response.json({ code: "BUSY", error: "Try again later." }, { status }) : ownReport();
    vi.useFakeTimers();
    await mount();
    await pass(200);
    offline = true;
    await pass(65_000);
    await act(async () => button("Rip · $")?.click());
    // Rip asks again, through the read's own retries, before it answers.
    await pass(15_000);
    expect(host.textContent).toContain("We’ll check again in a minute");
    expect(opens).toEqual([]);
    offline = false;
    await pass(61_000);
    await act(async () => button("Rip · $")?.click());
    await pass(200);
    expect(opens).toHaveLength(1);
    expect(sign).not.toHaveBeenCalled();
  },
);

it("does not keep polling for an unknown destination mint", async () => {
  report = () => Response.json({ code: "UNKNOWN_TOKEN", error: "Unknown mint." }, { status: 404 });
  vi.useFakeTimers();
  await mount();
  await pass(125_000);
  expect(reportReads).toBe(1);
  vi.useRealTimers();
  await click("Rip · $");
  await wait(() => host.textContent.includes("can't be bought for this token"));
  // Rip asks once more before it answers, and no further.
  expect(reportReads).toBe(2);
  expect(opens).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("limits a SOL Pack to SOL and USDC even when Ben holds other tokens", async () => {
  await mount();
  await click("Rip · $");
  await wait(() => !!button("$40.00"));
  expect(host.textContent).not.toMatch(/TROLL|XORA/);
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  expect(host.textContent).not.toContain("Pick another token");
  expect(host.textContent).toContain("12.8 USDC from your existing balance");
  expect(host.textContent).toContain("second swap fee");
  await click("Back to payment options");
  expect(button("Swap SOL")).toBeUndefined();
  expect(sign).not.toHaveBeenCalled();
});

it("stops a token payment whose USDC balance changed before the swap", async () => {
  await mount();
  await click("Rip · $");
  await click("$40.00");
  await wait(() => !!button("Swap SOL"));
  balance = 25_000_000n;
  await click("Swap SOL");
  await wait(() => host.textContent.includes("balance changed"));
  expect(sign).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
});

it("says a sold-out Pack is sold out on Rip and opens nothing", async () => {
  listed = soldOut();
  await mount();
  await click("Rip · $");
  await wait(() => host.textContent.includes("This Pack is sold out."));
  expect(opens).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("explains a missing catalogue on Rip without recommending another Pack", async () => {
  report = () => ({
    token: { mint, symbol },
    packs: [],
    problem: "The Pack catalogue could not be read.",
    checkedAt: Date.now(),
  });
  await mount();
  await click("Rip · $");
  await wait(() => host.textContent.includes("The Pack catalogue could not be read."));
  expect(host.textContent).not.toContain("Pick another");
  expect(opens).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("does not use a different mint's checkout terms even for a matching Pack", async () => {
  report = () => ({ ...ownReport(), token: { mint: "other-mint", symbol: "OTHER" } });
  await mount();
  await click("Rip · $");
  await wait(() => host.textContent.includes("do not match this mint"));
  expect(host.textContent).not.toContain("OTHER");
  expect(opens).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("explains the SOL destination restriction before opening a checkout", async () => {
  mint = WSOL;
  window.history.replaceState(null, "", `/?token=${mint}&pack=${code}`);
  await mount();
  await click("Rip · $");
  await wait(() => host.textContent.includes("SOL is not offered as a sale destination yet"));
  expect(button("Swap SOL")).toBeUndefined();
  expect(opens).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("opens a fresh direct checkout for the exact mint and stops a changed quote before signing", async () => {
  mint = BONK;
  symbol = "BONK";
  window.history.replaceState(null, "", `/?token=${mint}&pack=${code}`);
  quoteMoves = true;
  const [first, ...rest] = BEN_REPORT.tokens;
  verdicts = () => ({ ...BEN_REPORT, tokens: [{ ...first, mint: BONK, symbol: "BONK" }, ...rest] });
  await mount();
  await click("Rip · $");
  await wait(() => !!button("$40.00"));
  expect(opens).toEqual([{ destination: BONK, wallet: wallet.address, source: "direct" }]);
  expect(host.textContent).not.toMatch(/TROLL|XORA/);
  await click("$40.00");
  await wait(() => !!button("Swap BONK"));
  await click("Swap BONK");
  await wait(() => host.textContent.includes("swap quote changed"));
  expect(sign).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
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
  await wait(() => host.textContent.includes(CHANGED));
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ code }),
    expect.objectContaining({ sealPath }),
  );
  expect(sign).not.toHaveBeenCalled();
});

it("hands the opening the community name and neutral seal when neither creator nor token has a logo", async () => {
  balance = 32_000_000n;
  page = {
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
  await mount();
  await click("Rip · $");
  await wait(() => begin.mock.calls.length > 0);
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ code }),
    expect.objectContaining({ sealImage: undefined, sealPath: NEUTRAL_SEAL, sealName: "Solana Club" }),
  );
});
