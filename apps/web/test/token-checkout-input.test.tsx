// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TOKEN_CHECKOUT_FIXTURES } from "@/app/dev/token-checkout/fixtures";
import { useTokenPay } from "@/components/TokenPaySheet";
import { TokenCheckout } from "@/components/tokens/TokenCheckout";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import { checkoutInputRead } from "@/lib/data/checkout";
import type { AppWallet } from "@/lib/wallet/types";
import { BEN_REPORT } from "./fixtures/token-pay";
import { createRoot, type Root } from "./helpers/dataRoot";

const id = "a".repeat(32);
const pack = TOKEN_CHECKOUT_FIXTURES.pay.pack;
if (!pack) throw new Error("The payment fixture needs a Pack");
const code = pack.code;
const mint = "SOL-mint";
const sign = vi.fn(async (transaction: Uint8Array) => transaction);
const wallet = {
  name: "Ana",
  address: address(BEN_REPORT.wallet),
  signTransaction: sign,
  isCurrent: () => connected,
};
let fresh = false;
let automatic = false;
let connected: boolean;
let limited: boolean;
let balance: bigint;
let reserve: () => void;
let host: HTMLElement;
let root: Root;
const delivered = vi.fn();
const begin = vi.fn(() => ({ fail: () => {}, setStage: vi.fn(), expect: vi.fn(), deliver: delivered }));
let complete = false;
const replace = vi.fn();
const sent = vi.fn();
const quote = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: replace }),
  useSearchParams: () =>
    new URLSearchParams(fresh ? {} : automatic ? { session: id, from: "mint" } : { session: id }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/Dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
}));
vi.mock("@/components/RipProvider", () => ({
  useRip: () => ({ begin }),
}));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet }) }));
vi.mock("@/lib/chain", async (original) => ({
  ...(await original<typeof import("@/lib/chain")>()),
  usdcBalance: async () => balance,
  sendAndConfirm: async () => {
    sent();
    balance = 25_000_000n;
    return "sent";
  },
}));
vi.mock("@/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("@/lib/tokenSwap")>()),
  swapsOn: () => true,
  quoteSwap: async ({ inputMint }: { inputMint: string }) => {
    quote(inputMint);
    return {
      mode: "ExactOut",
      spendMax: fresh && quote.mock.calls.length > 1 ? 180_000_000n : 170_000_000n,
      receiveMin: 12_200_000n,
      impact: 0,
      raw: {},
    };
  },
  swapTransaction: async () => ({ transaction: new Uint8Array(65), lastValidBlockHeight: 42n }),
}));
vi.mock("@/lib/flow", async (original) => ({
  ...(await original<typeof import("@/lib/flow")>()),
  ripPack: async (payer: AppWallet, _pack: unknown, stage: (s: string) => void) => {
    if (complete) stage("paying");
    reserve();
    await payer.signTransaction(new Uint8Array([7]));
    if (complete) {
      stage("confirming");
      expect(begin).not.toHaveBeenCalled();
      stage("opening");
      return { card: { address: "card" }, buyback: 1n };
    }
    throw new Error("Pack payment failed.");
  },
}));
const button = (words: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent.includes(words) && !b.disabled);
const wait = async (check: () => boolean) => {
  for (let n = 0; n < 60 && !check(); n++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  expect(check(), host.textContent ?? "").toBe(true);
};
const click = async (words: string) => {
  await wait(() => !!button(words));
  await act(async () => button(words)?.click());
};
const mount = async () => {
  root = createRoot(host);
  await act(async () => root.render(<TokenCheckout mint={mint} code={code} />));
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  complete = false;
  fresh = false;
  automatic = false;
  limited = false;
  connected = true;
  balance = 12_800_000n;
  reserve = () => {};
  checkoutSecrets.keep(id, "secret");
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/packs") return Response.json({ packs: [pack] });
    if (url.startsWith("/api/tokens/verdicts?")) return Response.json(BEN_REPORT);
    if (url === `/api/checkout/sessions/${id}`)
      return Response.json({
        session: {
          state: "opened",
          id,
          kind: "public",
          destination: mint,
          packs: [code],
          wallet: wallet.address,
        },
      });
    if (url === `/api/tokens/${mint}/packs`)
      return Response.json({
        token: { mint, symbol: "SOL" },
        checkedAt: Date.now(),
        swapsLive: true,
        packs: [
          {
            ...pack,
            eligibility: limited
              ? { state: "limited", reason: "Large sales cannot swap" }
              : { state: "available", reason: "" },
          },
        ],
      });
    throw new Error(`Unexpected read ${url}`);
  });
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  checkoutSecrets.forget(id);
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it.each(["SOL", "TROLL"])(
  "swaps %s just once for a SOL checkout and resumes at USDC after a failed payment",
  async (symbol) => {
    await mount();
    await click("Pay with another token");
    await click(symbol);
    await wait(() => !!button(`Swap ${symbol}`));
    expect(host.textContent).toContain("After Reveal");
    await click(`Swap ${symbol}`);
    await wait(() => host.textContent.includes("Pack payment failed."));
    expect(quote.mock.calls).toEqual([[`${symbol}-mint`], [`${symbol}-mint`]]);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sign).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
    await mount();
    await wait(() => !!button("Rip ·"));
    expect(host.textContent).toContain("25.00 USDC");
    expect(button("Pay with another token")).toBeUndefined();
    await click("Rip ·");
    await wait(() => sign.mock.calls.length === 3);
    expect(sent).toHaveBeenCalledTimes(1);
  },
);
it("refreshes USDC when the saved swap resolves after returning", async () => {
  await mount();
  await wait(() => !!button("Pay with another token"));
  const key = checkoutInputRead(id).queryKey;
  await act(async () => {
    root.client.setQueryData(key, "pending");
  });
  expect(button("Pay with another token")).toBeUndefined();
  balance = 25_000_000n;
  await act(async () => {
    root.client.setQueryData(key, "swapped");
  });
  await wait(() => !!button("Rip ·"));
  expect(button("Pay with another token")).toBeUndefined();
});
it.each(["wallet", "eligibility"])(
  "stops before signing if %s changes during reservation",
  async (change) => {
    balance = 25_000_000n;
    reserve = () => {
      if (change === "wallet") connected = false;
      else limited = true;
    };
    await mount();
    await click("Rip ·");
    await wait(() =>
      host.textContent.includes(change === "wallet" ? "Connect it" : "Large sales cannot swap"),
    );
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
  await act(async () => root.render(<Choice />));
  await click("Choose input");
  await wait(() => !!button("TROLL"));
  expect(fetch.mock.calls.find(([url]) => String(url).includes("verdicts?"))?.[0]).not.toContain(
    "cover=whole",
  );
  fetch.mockRestore();
});

it.each([0, 50000])(
  "restores the high estimate as soon as a %ims-old route expires in open checkout",
  async (age) => {
    const original = fetch;
    limited = true;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url === `/api/tokens/${mint}/packs?compare=${code}`) {
        const row = { usdc: "25000000", units: "1000000000" };
        return Response.json({
          at: Date.now(),
          prices: {
            direct: row,
            low: row,
            typical: row,
            high: { usdc: "50000000", units: limited ? null : "2000000000" },
          },
        });
      }
      if (url === `/api/tokens/${mint}/packs`) {
        const data = await (await original(url)).json();
        data.token.decimals = 9;
        if (limited) data.checkedAt -= age;
        if (limited) data.packs[0].eligibility.unquotable = { aboveUsdc: "25000000", chance: 0.25 };
        return Response.json(data);
      }
      return original(url);
    });
    vi.useFakeTimers();
    try {
      await mount();
      await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
      expect(host.textContent).toContain("Large sales cannot swap");
      expect(host.textContent).toContain("No quote");
      limited = false;
      await act(async () => void (await vi.advanceTimersByTimeAsync(61000 - age)));
      await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
      expect(host.textContent).not.toContain("Large sales cannot swap");
      expect(host.textContent).toContain("High · $50.00");
      expect(host.textContent).toContain("Network fees");
      expect(host.textContent).toContain("0.001 SOL");
      expect(host.textContent).toContain("price impact");
      expect(host.textContent).not.toContain("No quote");
      expect(sign).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each([429, 503])("resumes checkout after a %i interrupts the eligibility refresh", async (status) => {
  const original = fetch;
  let offline = false;
  vi.stubGlobal("fetch", async (url: string) => {
    if (offline && url === `/api/tokens/${mint}/packs`)
      return Response.json({ code: "BUSY", error: "Try again later." }, { status });
    return original(url);
  });
  vi.useFakeTimers();
  try {
    await mount();
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    expect(button("Pay with another token")).toBeDefined();
    offline = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(65000)));
    expect(button("Pay with another token")).toBeUndefined();
    expect(host.textContent).toContain("We’ll check again in a minute");
    offline = false;
    await act(async () => void (await vi.advanceTimersByTimeAsync(61000)));
    expect(button("Pay with another token")).toBeDefined();
    expect(sign).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("does not keep polling for an unknown destination mint", async () => {
  const original = fetch;
  let reads = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url !== `/api/tokens/${mint}/packs`) return original(url);
    reads++;
    return Response.json({ code: "UNKNOWN_TOKEN", error: "Unknown mint." }, { status: 404 });
  });
  vi.useFakeTimers();
  try {
    await mount();
    await act(async () => void (await vi.advanceTimersByTimeAsync(125000)));
    expect(reads).toBe(1);
    expect(host.textContent).toContain("can't be bought");
    expect(button("Pay with another token")).toBeUndefined();
    expect(sign).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("limits an automatic SOL Pack to SOL and USDC even when Ana holds other tokens", async () => {
  automatic = true;
  await mount();
  await click("Pay with SOL");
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

it("explains a missing catalogue at checkout without recommending another Pack", async () => {
  automatic = true;
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string) =>
    url === `/api/tokens/${mint}/packs`
      ? Response.json({
          token: { mint, symbol: "SOL" },
          packs: [],
          problem: "The Pack catalogue could not be read.",
          checkedAt: Date.now(),
        })
      : original(url),
  );
  await mount();
  await wait(() => host.textContent.includes("The Pack catalogue could not be read."));
  expect(sign).not.toHaveBeenCalled();
});

it("does not show a different mint's cached checkout terms even for a matching Pack", async () => {
  automatic = true;
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string) => {
    const result = await original(url);
    if (url !== `/api/tokens/${mint}/packs`) return result;
    return Response.json({ ...(await result.json()), token: { mint: "other-mint", symbol: "OTHER" } });
  });
  await mount();
  await wait(() => host.textContent.includes("do not match this mint"));
  expect(host.textContent).not.toContain("OTHER");
  expect(button("Rip ·")).toBeUndefined();
  expect(sign).not.toHaveBeenCalled();
});

it.each(["disabled", "sold out", "balance changed"])("stops automatic payment when %s", async (reason) => {
  automatic = true;
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string) => {
    const result = await original(url);
    if (reason === "disabled" && url === `/api/tokens/${mint}/packs`)
      return Response.json({ ...(await result.json()), swapsLive: false });
    if (reason === "sold out" && url === "/api/packs")
      return Response.json({ packs: [{ ...pack, tiers: pack?.tiers.map((t) => ({ ...t, stock: 0 })) }] });
    return result;
  });
  await mount();
  if (reason === "balance changed") {
    await click("Pay with SOL");
    await click("$40.00");
    await wait(() => !!button("Swap SOL"));
    balance = 25_000_000n;
    await click("Swap SOL");
    await wait(() => host.textContent.includes("balance changed"));
  } else {
    await wait(() => host.textContent.includes(reason === "disabled" ? "Swaps are unavailable" : "sold out"));
    expect(button("Pay with SOL")).toBeUndefined();
  }
  expect(sign).not.toHaveBeenCalled();
});

it("explains the SOL destination restriction before opening a checkout", async () => {
  fresh = true;
  const sol = "So11111111111111111111111111111111111111112";
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url !== `/api/tokens/${sol}/packs`) return original(url);
    return Response.json({
      ...(await (await original(`/api/tokens/${mint}/packs`)).json()),
      token: { mint: sol, symbol: "SOL" },
    });
  });
  root = createRoot(host);
  await act(async () => root.render(<TokenCheckout mint={sol} code={code} />));
  await wait(() => host.textContent.includes("SOL is not offered"));
  expect(button("Pay with SOL")).toBeUndefined();
  expect(button("Rip ·")).toBeUndefined();
});

it("opens a fresh direct checkout for the exact mint and stops a changed quote before signing", async () => {
  fresh = true;
  const selected = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const original = fetch;
  const opens: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, options?: RequestInit) => {
    if (url === "/api/checkout/sessions") opens.push(JSON.parse(String(options?.body)));
    if (url.startsWith("/api/checkout/sessions")) {
      const { session } = await (await original(`/api/checkout/sessions/${id}`)).json();
      return Response.json({
        session: { ...session, source: "direct", destination: selected },
        secret: "secret",
      });
    }
    if (url === `/api/tokens/${selected}/packs`)
      return Response.json({
        ...(await (await original(`/api/tokens/${mint}/packs`)).json()),
        token: { mint: selected, symbol: "BONK" },
      });
    if (url.startsWith("/api/tokens/verdicts?"))
      return Response.json({
        ...BEN_REPORT,
        tokens: [{ ...BEN_REPORT.tokens[0], mint: selected, symbol: "BONK" }, ...BEN_REPORT.tokens.slice(1)],
      });
    return original(url);
  });
  root = createRoot(host);
  await act(async () => root.render(<TokenCheckout mint={selected} code={code} />));
  await click("Pay with BONK");
  expect(opens).toEqual([{ destination: selected, wallet: wallet.address, source: "direct" }]);
  await click("$40.00");
  await wait(() => !!button("Swap BONK"));
  expect(host.textContent).not.toMatch(/TROLL|XORA/);
  await click("Swap BONK");
  await wait(() => host.textContent.includes("swap quote changed"));
  expect(sign).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
});

it("hands the checkout seal to the opening and rechecks every pullable tier before signing", async () => {
  automatic = true;
  balance = 32_000_000n;
  const original = fetch;
  reserve = () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url === "/api/packs"
        ? Response.json({
            packs: [
              { ...pack, tiers: pack?.tiers.map((tier, i) => (i === 0 ? { ...tier, stock: 0 } : tier)) },
            ],
          })
        : original(url),
    );
  };
  await mount();
  await wait(() => !!button("Rip ·"));
  const sealPath = host.querySelector(".pack-face svg path")?.getAttribute("d");
  expect(sealPath).toBeTruthy();
  await click("Rip ·");
  await wait(() => host.textContent.includes("sold out"));
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ code }),
    expect.objectContaining({ sealPath }),
  );
  expect(sign).not.toHaveBeenCalled();
});

it("takes one shelf press through payment before opening the token-sealed vault", async () => {
  fresh = true;
  if (!pack) throw new Error("Missing Pack");
  complete = true;
  balance = 32_000_000n;
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string) =>
    url === "/api/checkout/sessions"
      ? Response.json({
          session: {
            state: "opened",
            id,
            kind: "public",
            destination: mint,
            packs: [code],
            wallet: wallet.address,
          },
          secret: "secret",
        })
      : original(url),
  );
  root = createRoot(host);
  await act(async () =>
    root.render(<TokenCheckout mint={mint} code={code} shelf={{ pack, sealPath: "foil" }} />),
  );
  await wait(() => !!button("Rip ·"));
  expect(host.querySelector(".tc-box")).toBeNull();
  reserve = () => {
    expect(begin).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  };
  await click("Rip ·");
  await wait(() => delivered.mock.calls.length === 1);
  expect(sign).toHaveBeenCalledTimes(1);
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ code }),
    expect.objectContaining({ stage: "opening", sealPath: "foil" }),
  );
  expect(replace).toHaveBeenCalledWith(expect.stringContaining(`session=${id}`));
});
