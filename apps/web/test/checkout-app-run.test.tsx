// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { CheckoutView } from "@/components/checkout/CheckoutView";
import { AppWindow } from "@/components/checkout/CheckoutWindow";
import { checkoutApi } from "@/lib/checkout/api";
import type { WindowSession } from "@/lib/checkout/session";
import { type AppPorts, openAppCheckout } from "@/lib/checkoutRun/app";
import { appScreen } from "@/lib/checkoutRun/appScreen";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { sessionSettling } from "@/lib/data/checkout";

/** A guard that lets every payment through: these tests are about the requests around it. */
const OPEN = { before: async () => {}, after: async () => {} };

const revealed: WindowSession = {
  id: "one",
  wallet: "Ana",
  state: "revealed",
  packs: [],
  look: { ribbon: "show", reveal: "rip" },
  returnUrl: "https://app.test",
  app: {
    id: "ben",
    name: "Ben",
    theme: { accent: "red", text: "white", background: "black" },
    depositToken: "mint",
  },
  card: { address: "otter", name: "Otter", imageUrl: null },
};
const sold: WindowSession = { ...revealed, state: "sold", sale: { signature: "sale", amount: "31000000" } };
const facts = {
  buyback: 31000000n,
  deposit: {
    mint: "mint",
    amount: "41000000",
    symbol: "FROG",
    decimals: 6,
    value: "$31",
    verdict: "can-pay",
    reason: "",
    attribution: ATTRIBUTION,
  },
} as const;
afterEach(() => vi.unstubAllGlobals());
function setup(initial = revealed) {
  let current = initial;
  const listeners = new Set<() => void>();
  const put = (s: WindowSession) => {
    current = s;
    for (const f of listeners) f();
  };
  const log: unknown[] = [];
  const refusal = { code: "", mismatch: false, unfit: false };
  const tell = vi.fn(),
    announce = vi.fn();
  const ports: AppPorts = {
    server: { ...checkoutApi },
    swapsLive: true,
    wallet: {
      address: "Ana",
      current: () => true,
      sign: async (bytes) => {
        log.push(["sign", bytes[0]]);
        return Uint8Array.of(bytes[0] + 1);
      },
    },
    cache: {
      current: () => current,
      watch: (f) => {
        listeners.add(f);
        return () => listeners.delete(f);
      },
      put,
      cancel: async () => {},
      refresh: () => {},
      changed: () => {},
    },
    clock: { now: () => 1000 },
    tell,
    announce,
    select: vi.fn(),
    rip: vi.fn(),
    report: vi.fn(async () => ({
      refund: 31000000n,
      transaction: Uint8Array.of(7),
      signature: () => "sig",
      submit: async () => "sig",
    })),
  };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    log.push([init.method, path, body]);
    if (refusal.code)
      return Response.json(
        { code: refusal.code, error: "Unavailable", solNeedLamports: 900000 },
        { status: 409 },
      );
    if (refusal.unfit && body.sellFor === "token")
      return Response.json({ code: "SALE_SWAP_UNFIT" }, { status: 409 });
    if (path.endsWith("/cancel-approval")) return Response.json({});
    if (path.endsWith("-quote")) {
      const sellFor = refusal.mismatch ? "usdc" : body.sellFor;
      refusal.mismatch = false;
      return Response.json({
        session: current,
        approvalId: "approval",
        transaction: sellFor === "usdc" ? "Aw==" : sellFor ? "AQ==" : "BQ==",
        sellFor,
        solNeedLamports: 900000,
        quote: {
          inAmount: "31000000",
          outAmount: "41000000",
          minOut: sellFor === "usdc" ? "31000000" : "40123456",
          validUntil: "120",
          validForSecs: 60,
          feeLamports: 5000,
        },
      });
    }
    return Response.json(
      {
        session: path.endsWith("/sell")
          ? { ...current, salePending: "sale" }
          : { ...current, swapPending: "swap" },
      },
      { status: 202 },
    );
  });
  const run = openAppCheckout(ports);
  return { run, ports, put, log, refusal, tell, announce };
}
function rendered(screen: ReturnType<typeof appScreen>, network: "devnet" | "mainnet" = "mainnet") {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <CheckoutView app={revealed.app} screen={screen} network={network} />,
  );
  return host;
}
const rootPath = "/api/checkout/sessions/one/";
const ask = ["POST", `${rootPath}sell-quote`, { sellFor: "token" }];
it("shows the minimum and total SOL before one approval per issue in StrictMode", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const f = setup();
  f.refusal.unfit = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const click = async (words: string) => {
    const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes(words));
    expect(button?.disabled, host.textContent ?? "").toBe(false);
    await act(async () => button?.click());
  };
  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <AppWindow run={f.run} facts={facts} network="mainnet" />
        </StrictMode>,
      ),
    );
    await click("Sell and deposit");
    expect(host.textContent).toMatch(/31 USDC.*0.0009 SOL/);
    expect(f.log).toEqual([ask, ["POST", `${rootPath}sell-quote`, { sellFor: "usdc" }]]);
    await click("Approve");
    await act(async () => f.put(sold));
    expect(f.run.state().quote).toMatchObject({
      quote: { minOut: 40123456n },
      symbol: "FROG",
      decimals: 6,
      solNeedLamports: 900000,
    });
    expect(host.textContent).toContain(
      "You receive at least 40.123456 FROG. You need 0.0009 SOL for fees and account creation.",
    );
    await click("Approve");
    expect(f.log).toEqual([
      ask,
      ["POST", `${rootPath}sell-quote`, { sellFor: "usdc" }],
      ["sign", 3],
      ["POST", `${rootPath}sell`, { approvalId: "approval", signedTransaction: "BA==" }],
      ["POST", `${rootPath}swap-quote`, {}],
      ["sign", 5],
      ["POST", `${rootPath}swap`, { approvalId: "approval", signedTransaction: "Bg==" }],
    ]);
    expect(f.tell).not.toHaveBeenCalled();
    await act(async () =>
      f.put({ ...sold, swap: { signature: "swap", mint: "mint", amount: "41000000", decimals: 6 } }),
    );
    expect(f.tell).toHaveBeenCalledTimes(1);
    expect(f.announce).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});
it("asks again with the chosen destination and signs only the matching transaction", async () => {
  const f = setup();
  f.refusal.mismatch = true;
  await f.run.sell(facts);
  expect(f.log).toEqual([ask, ["POST", `${rootPath}cancel-approval`, { approvalId: "approval" }], ask]);
  await Promise.all([f.run.sell(facts), f.run.sell(facts)]);
  expect(f.log).toEqual([
    ask,
    ["POST", `${rootPath}cancel-approval`, { approvalId: "approval" }],
    ask,
    ["sign", 1],
    ["POST", `${rootPath}sell`, { approvalId: "approval", signedTransaction: "Ag==" }],
  ]);
});
it.each(["NOT_ENOUGH_SOL", "APP_ISSUE_LIMIT", "SESSION_ISSUE_LIMIT", "WALLET_ISSUE_LIMIT", "QUOTES_BUSY"])(
  "keeps the choice after %s",
  async (code) => {
    const f = setup();
    f.refusal.code = code;
    await f.run.sell(facts);
    const alert = rendered(appScreen(f.run.state(), facts, true)).querySelector('[role="alert"]');
    if (code === "NOT_ENOUGH_SOL") {
      expect(f.run.state().notice).toEqual({ solNeedLamports: 900000 });
      expect(alert?.textContent).toBe("Not enough SOL. You need 0.0009 SOL for fees and account creation.");
      expect(alert?.querySelector(".token-amount")?.textContent).toBe("0.0009 SOL");
    } else {
      // Words are a toast, which a static render does not draw.
      expect(alert).toBeNull();
      expect(f.run.state().notice).toMatch(/try again/i);
    }
    expect(f.run.state().intent).toBe("token");
    f.refusal.code = "";
    await f.run.sell(facts);
    expect(f.log).toEqual([ask, ask]);
  },
);
it.each([
  { ...revealed, salePending: "s" },
  { ...sold, swapPending: "s" },
  { ...sold, swapUnverified: true as const },
  { ...revealed, swapUnverified: true as const },
])("resumes without approval %o", (session) => {
  const f = setup(session);
  const leave = f.run.subscribe(() => {});
  leave();
  f.run.subscribe(() => {});
  expect(sessionSettling(session, false)).toBe(!session.swapUnverified);
  expect(
    JSON.stringify(appScreen(f.run.state(), facts, true), (_, v) => (typeof v === "bigint" ? String(v) : v)),
  ).toMatch(session.swapUnverified ? /checking.*by hand/i : /checking|swapping/i);
  expect(f.log).toEqual([]);
  expect(f.tell).not.toHaveBeenCalled();
});
it("finishes a paid Pack after unsubscribe and observes its Card on remount", async () => {
  const f = setup({ ...revealed, state: "opened", card: undefined });
  const paid = Promise.withResolvers<void>();
  const delivered = vi.fn();
  f.ports.rip = async () => {
    await paid.promise;
    f.put(revealed);
    delivered();
  };
  const leave = f.run.subscribe(() => {});
  const payment = f.run.pay({ code: "one" } as import("@/lib/packs").Pack, OPEN);
  leave();
  paid.resolve();
  expect(await payment).toBe(true);
  expect(delivered).toHaveBeenCalledOnce();
  f.run.subscribe(() => {});
  expect(f.run.state().session).toBe(revealed);
});
it("continues the paid session once across a replay", async () => {
  const start: WindowSession = { ...revealed, state: "opened", card: undefined };
  const f = setup(start);
  f.ports.server = {
    ...f.ports.server,
    continueInto: async () => ({ ...start, state: "abandoned", continuedIn: "older" }),
  };
  const leave = f.run.subscribe(() => {});
  await f.run.continueInto("older");
  leave();
  f.run.subscribe(() => {});
  expect(f.ports.select).toHaveBeenCalledExactlyOnceWith("older");
});

it("requires fresh terms if another Card replaces the quoted one", async () => {
  const f = setup();
  f.run.subscribe(() => {});
  await f.run.sell(facts);
  f.put({ ...revealed, card: { address: "new", name: "New", imageUrl: null } });
  await f.run.sell(facts);
  expect(f.log).toEqual([ask, ask]);
});
it("reads the accepted sale after a lost response without signing twice", async () => {
  const f = setup();
  f.ports.server.sendSale = vi.fn(async () => {
    throw Error("lost response");
  });
  f.ports.cache.refresh = () => f.put({ ...revealed, salePending: "sig" });
  f.run.subscribe(() => {});
  await f.run.sell(facts);
  await f.run.sell(facts);
  await f.run.sell(facts);
  expect(f.log).toEqual([ask, ["sign", 1]]);
});
it("leaves an expired offer unsigned and asks for new terms", async () => {
  const f = setup();
  await f.run.sell(facts);
  f.ports.clock.now = () => 62000;
  await f.run.sell(facts);
  expect(f.log).toEqual([ask, ask]);
});
it("uses a plain sale only when neither issued sale fits", async () => {
  const f = setup();
  f.refusal.code = "SALE_SWAP_UNFIT";
  await f.run.sell(facts);
  expect(f.log).toEqual([ask, ["POST", `${rootPath}sell-quote`, { sellFor: "usdc" }]]);
  expect(f.ports.report).toHaveBeenCalledExactlyOnceWith(revealed, facts.buyback);
});
it("offers a fresh swap after a refused send and never repeats the sale", async () => {
  const f = setup(sold);
  f.run.subscribe(() => {});
  await f.run.swap(facts);
  f.refusal.code = "NOT_ENOUGH_SOL";
  await f.run.swap(facts);
  expect(f.run.state().notice).toEqual({ solNeedLamports: 900000 });
  expect(
    rendered(appScreen(f.run.state(), facts, true)).querySelector('[role="alert"] .token-amount')
      ?.textContent,
  ).toBe("0.0009 SOL");
  expect(f.run.state().intent).toBe("token");
  f.refusal.code = "";
  await f.run.swap(facts);
  const quote = ["POST", `${rootPath}swap-quote`, {}];
  expect(f.log).toEqual([
    quote,
    ["sign", 5],
    ["POST", `${rootPath}swap`, { approvalId: "approval", signedTransaction: "Bg==" }],
    quote,
  ]);
});
it("keeps a Card in one request without asking the wallet to sign", async () => {
  const f = setup();
  const keep = vi.fn(async () => ({ ...revealed, state: "kept" as const }));
  f.ports.server.keep = keep;
  await Promise.all([f.run.keep(), f.run.keep()]);
  expect(keep).toHaveBeenCalledExactlyOnceWith("one");
  expect(f.run.state().session?.state).toBe("kept");
  expect(f.log).toEqual([]);
});

it.each([true, false])("requests an issued USDC sale on devnet, deposit token %s", async (token) => {
  const initial = token ? revealed : { ...revealed, app: { ...revealed.app, depositToken: undefined } };
  const f = setup(initial);
  const run = openAppCheckout({ ...f.ports, swapsLive: false });
  run.subscribe(() => {});
  await run.sell(facts);
  const screen = appScreen(run.state(), facts, false);
  expect(run.state().quote).toMatchObject({
    quote: { minOut: 31000000n },
    symbol: "USDC",
    decimals: 6,
    solNeedLamports: 900000,
  });
  expect(screen.kind).toBe("reveal");
  const terms = rendered(screen, "devnet").querySelector('[role="status"]');
  expect(terms?.textContent).toBe(
    "You receive at least 31 USDC. You need 0.0009 SOL for fees and account creation.",
  );
  expect(Array.from(terms?.querySelectorAll(".token-amount") ?? [], (el) => el.textContent)).toEqual([
    "31 USDC",
    "0.0009 SOL",
  ]);
  await run.sell(facts);
  expect(f.log).toEqual([
    ["POST", `${rootPath}sell-quote`, { sellFor: "usdc" }],
    ["sign", 3],
    ["POST", `${rootPath}sell`, { approvalId: "approval", signedTransaction: "BA==" }],
  ]);
  const receipt: WindowSession = { ...initial, state: "sold", sale: sold.sale };
  if (token) {
    f.put({ ...receipt, rehearsalPending: true });
    expect(f.tell).not.toHaveBeenCalled();
    receipt.rehearsedSwap = { mint: "mint", amount: "41000000", decimals: 6, rehearsed: true };
  }
  f.put(receipt);
  expect(f.tell).toHaveBeenCalledExactlyOnceWith(receipt, undefined);
  expect(f.ports.report).not.toHaveBeenCalled();
});
it("offers the USDC sale when the deposit token cannot be bought", async () => {
  const f = setup();
  const refused = { ...facts, deposit: { ...facts.deposit, verdict: "cant-pay" as const } };
  await f.run.sell(refused);
  expect(f.log).toEqual([["POST", `${rootPath}sell-quote`, { sellFor: "usdc" }]]);
  const screen = appScreen(f.run.state(), refused, true);
  expect(screen.kind).toBe("reveal");
  expect(f.run.state().quote).toMatchObject({ quote: { minOut: 31000000n }, symbol: "USDC", decimals: 6 });
  expect(rendered(screen).querySelector('[role="status"] .token-amount')?.textContent).toBe("31 USDC");
});

it("requires a fresh press at 28 when Ana saw 31 before an issued sale", async () => {
  const f = setup();
  const issue = f.ports.server.sellQuote;
  f.ports.server.sellQuote = async (...args) => {
    const q = await issue(...args);
    return { ...q, quote: { ...q.quote, inAmount: 28000000n } };
  };
  expect(appScreen(f.run.state(), facts, true)).toMatchObject({ buyback: 31000000n });
  await f.run.sell(facts);
  expect(appScreen(f.run.state(), facts, true)).toMatchObject({
    buyback: 28000000n,
    terms: undefined,
    error: expect.stringMatching(/price/i),
  });
  await f.run.sell(facts);
  expect(f.log).toEqual([ask, ["POST", `${rootPath}cancel-approval`, { approvalId: "approval" }], ask]);
  await f.run.sell(facts);
  expect(f.log[3]).toEqual(["sign", 1]);
});
it("rechecks a higher displayed price before signing an outstanding sale", async () => {
  const f = setup();
  await f.run.sell(facts);
  const higher = { ...facts, buyback: 32000000n };
  await f.run.sell(higher);
  expect(f.log).toEqual([ask, ["POST", `${rootPath}cancel-approval`, { approvalId: "approval" }]]);
  expect(appScreen(f.run.state(), higher, true)).toMatchObject({ buyback: 31000000n, terms: undefined });
});
it("polls an accepted Pack after reload until the Card arrives", async () => {
  const f = setup({ ...revealed, state: "opened", card: undefined, confirming: { code: "pokemon_25" } });
  f.run.subscribe(() => {});
  expect(sessionSettling(f.run.state().session, false)).toBe(true);
  expect(appScreen(f.run.state(), { packs: [] }, true).kind).toBe("opening");
  expect(await f.run.pay({ code: "pokemon_25" } as import("@/lib/packs").Pack, OPEN)).toBe(false);
  f.put(revealed);
  expect(appScreen(f.run.state(), facts, true).kind).toBe("reveal");
});
it.each([undefined, "reading"] as const)("shows a swap refusal with price %s", async (deposit) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const f = setup(sold);
  f.refusal.code = "NOT_ENOUGH_SOL";
  await f.run.swap(facts);
  const host = document.createElement("div"),
    root = createRoot(host);
  try {
    await act(async () => root.render(<AppWindow run={f.run} facts={{ deposit }} network="mainnet" />));
    expect(host.textContent).toContain("0.0009 SOL");
  } finally {
    act(() => root.unmount());
  }
});
it("offers a retry when the sold Card's token price fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const f = setup(sold);
  const host = document.createElement("div"),
    root = createRoot(host);
  const retryDeposit = vi.fn();
  try {
    await act(async () => root.render(<AppWindow run={f.run} facts={{ retryDeposit }} network="mainnet" />));
    expect(host.textContent).toMatch(/could not read.*price/i);
    const button = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Try again"),
    );
    await act(async () => button?.click());
    expect(retryDeposit).toHaveBeenCalledOnce();
    expect(f.tell).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});
it("stays on an ended checkout after Back until the Player presses the return button or ×", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const f = setup({ ...sold, app: { ...sold.app, depositToken: undefined } });
  const leave = vi.fn();
  f.ports.leave = leave;
  const host = document.createElement("div"),
    root = createRoot(host);
  try {
    await act(async () => root.render(<AppWindow run={f.run} facts={{}} network="mainnet" />));
    expect(f.tell).toHaveBeenCalledOnce();
    const event = Object.assign(new Event("pageshow"), { persisted: true });
    await act(async () => {
      window.dispatchEvent(event);
    });
    expect(leave).not.toHaveBeenCalled();
    const back = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Back to Ben");
    expect(back).toBeDefined();
    await act(async () => back?.click());
    expect(leave).toHaveBeenCalledOnce();
    await act(async () => host.querySelector<HTMLButtonElement>(".checkout-close")?.click());
    expect(leave).toHaveBeenCalledTimes(2);
    expect(f.tell).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});
it("discloses two approvals and the exact plain sale before signing a token choice", async () => {
  const f = setup();
  f.refusal.code = "SALE_SWAP_UNFIT";
  const submit = vi.fn(async () => "sig");
  f.ports.report = vi.fn(async () => ({
    transaction: Uint8Array.of(7),
    refund: 31000000n,
    signature: () => "sig",
    submit,
  }));
  f.ports.server.sold = async () => ({ pending: true, session: { ...revealed, salePending: "sig" } });
  await f.run.sell(facts);
  expect(f.log).toHaveLength(2);
  expect(f.run.state().plainRefund).toBe(31000000n);
  const terms = rendered(appScreen(f.run.state(), facts, true)).querySelector('[role="status"]');
  expect(terms?.textContent).toBe(
    "Two approvals: the sale, then the swap. If the swap fails you hold the USDC and can swap again. You receive at least 31 USDC.",
  );
  expect(terms?.querySelector(".token-amount")?.textContent).toBe("31 USDC");
  await f.run.sell(facts);
  expect(f.log.slice(2)).toEqual([["sign", 7]]);
  expect(submit).toHaveBeenCalledOnce();
  expect(f.ports.report).toHaveBeenCalledOnce();
});
it.each(["combined", "swap", "boundary", "after sale"])(
  "compares the minimum to the shown amount for %s",
  async (kind) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const f = setup(kind === "swap" ? sold : revealed);
    const { server } = f.ports;
    const minimum = kind === "boundary" ? 38950000n : 38000000n;
    const lower = async (p: ReturnType<typeof server.sellQuote>) => {
      const issue = await p;
      return { ...issue, quote: { ...issue.quote, minOut: minimum } };
    };
    const { sellQuote, swapQuote } = server;
    server.sellQuote = (...args) => lower(sellQuote(...args));
    server.swapQuote = (...args) => lower(swapQuote(...args));
    f.refusal.unfit = kind === "after sale";
    const host = document.createElement("div"),
      root = createRoot(host);
    try {
      await act(async () => root.render(<AppWindow run={f.run} facts={facts} network="mainnet" />));
      await act(async () => (kind === "swap" ? f.run.swap(facts) : f.run.sell(facts)));
      if (kind === "after sale") {
        await act(async () => f.run.sell(facts));
        await act(async () => f.put(sold));
      }
      if (kind === "boundary") expect(host.textContent).not.toContain("less than the");
      else
        expect(host.textContent).toContain(
          "This swap pays about 38 FROG, less than the 41 FROG shown. Approve it or keep your USDC.",
        );
      expect(f.log.filter((entry) => Array.isArray(entry) && entry[0] === "sign")).toHaveLength(
        kind === "after sale" ? 1 : 0,
      );
    } finally {
      act(() => root.unmount());
    }
  },
);
it("leaves a returned token sale on its ended screen even when the price is missing", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const f = setup(sold);
  f.ports.returned = () => true;
  const host = document.createElement("div"),
    root = createRoot(host);
  try {
    await act(async () => root.render(<AppWindow run={f.run} facts={{}} network="mainnet" />));
    expect(host.textContent).toContain("Back to Ben");
    expect(host.textContent).not.toMatch(/Try again|Deposit in Ben/);
    expect(f.tell).not.toHaveBeenCalled();
    expect(f.log).toEqual([]);
  } finally {
    act(() => root.unmount());
  }
});

it("times a newly paid Card's review from its grade, without signing or returning to the App", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const session: WindowSession = { ...revealed, look: { reveal: "review", ribbon: "hide" } };
  const f = setup({ ...session, state: "opened", card: undefined });
  f.ports.rip = async () => f.put(session);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AppWindow run={f.run} facts={facts} network="mainnet" />));
    await act(async () => {
      expect(await f.run.pay({ code: "one" } as import("@/lib/packs").Pack, OPEN)).toBe(true);
    });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(host.textContent).toContain("Condition…");
    const graded = { ...facts, cardFacts: [{ label: "Condition", value: "PSA 9" }] } as const;
    act(() => root.render(<AppWindow run={f.run} facts={graded} network="mainnet" />));
    act(() => {
      vi.advanceTimersByTime(2399);
    });
    expect(host.querySelector(".checkout-review")?.textContent).toContain("PSA 9");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(host.querySelector(".checkout-review")).toBeNull();
    expect(host.textContent).toContain("Sell and deposit");
    expect(f.log).toEqual([]);
    expect(f.tell).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});

it("keeps the App wait and shows a read limit or a declined payment's hold", () => {
  const holdUntil = 120000;
  const session = {
    ...revealed,
    state: "opened" as const,
    card: undefined,
    confirming: { code: "one", holdUntil },
  };
  const notice = "You declined in your wallet.";
  expect(appScreen({ session, notice }, {}, true)).toMatchObject({
    kind: "opening",
    message: `${notice} Your Pack is held for you until ${new Date(holdUntil).toLocaleTimeString()}. Try again then.`,
  });
  const readProblem = "Too many requests. Please wait 40 seconds and try again.";
  expect(appScreen({ session }, { readProblem }, true)).toMatchObject({
    kind: "opening",
    message: readProblem,
  });
});

it("checks whether a declined App payment is still held before offering Rip", async () => {
  const opened: WindowSession = { ...revealed, state: "opened", wallet: undefined, card: undefined };
  const f = setup(opened);
  f.run.subscribe(() => {});
  f.ports.rip = async () => {
    throw new Error("User rejected the request");
  };
  f.ports.cache.refresh = () => f.put({ ...opened, confirming: { code: "one", holdUntil: 120000 } });
  expect(await f.run.pay({ code: "one" } as import("@/lib/packs").Pack, OPEN)).toBe(false);
  expect(appScreen(f.run.state(), { packs: [] }, true)).toMatchObject({
    kind: "opening",
    message: expect.stringContaining("held for you until"),
  });
  f.put(opened);
  expect(appScreen(f.run.state(), { packs: [] }, true).kind).toBe("packs");
});

it("shows the retry notice through the jittered checkout wait", async () => {
  const { duringSwitch, BACK_SOON } = await import("@/lib/originWait");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
  const f = setup();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AppWindow run={f.run} facts={facts} network="mainnet" />));
    const request = vi
      .fn()
      .mockResolvedValueOnce({ status: 503, code: "ORIGIN_HELD" })
      .mockResolvedValue({ status: 200 });
    await act(async () => {
      void duringSwitch(request, true);
    });
    expect(host.textContent).toContain(BACK_SOON);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3300);
    });
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain(BACK_SOON);
  } finally {
    act(() => root.unmount());
    random.mockRestore();
    vi.useRealTimers();
  }
});

it("counts down a wallet approval after reload without asking again", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const f = setup({ ...revealed, approval: { kind: "sale", seconds: 2, asOf: 1234 } });
  f.ports.cache.refresh = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AppWindow run={f.run} facts={facts} network="mainnet" />));
    expect(host.textContent).toBe(
      "Another sale approval is open. If your wallet shows no request, try again in 2 seconds.",
    );
    vi.setSystemTime(Date.now() - 86400000);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(host.textContent).toContain("try again in 1 second");
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(host.textContent).not.toContain("approval is open");
    expect(f.ports.cache.refresh).toHaveBeenCalledTimes(1);
    expect(f.log).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("releases App terms when the wallet throws and allows another press", async () => {
  const f = setup();
  if (f.ports.wallet)
    f.ports.wallet.sign = async () => {
      throw Error("dismissed");
    };
  await f.run.sell(facts);
  await f.run.sell(facts);
  await f.run.sell(facts);
  expect(f.log).toEqual([ask, ["POST", `${rootPath}cancel-approval`, { approvalId: "approval" }], ask]);
});

it("keeps an App Card with displayed sale terms without contacting cancel", async () => {
  const f = setup();
  await f.run.sell(facts);
  expect(f.run.state().quote?.approvalId).toBeTruthy();
  const cancel = vi.fn().mockRejectedValue(Error("cancel unavailable"));
  f.ports.server.cancelApproval = cancel;
  f.ports.server.keep = async () => ({ ...revealed, state: "kept" });
  expect(await f.run.keep()).toBe(true);
  expect(cancel).not.toHaveBeenCalled();
  expect(f.run.state().session?.state).toBe("kept");
});

it.each(["sale", "swap"])(
  "frees an App %s at its approval's expiry when the wallet never answers, review time included",
  async (kind) => {
    vi.useFakeTimers();
    try {
      const f = setup(kind === "sale" ? revealed : sold);
      f.ports.clock.now = () => Date.now();
      const press = () => (kind === "sale" ? f.run.sell(facts) : f.run.swap(facts));
      await press();
      // Ana reads the terms for 52 of the approval's 60 seconds, then approves.
      await vi.advanceTimersByTimeAsync(52_000);
      let answer: ((signed: Uint8Array) => void) | undefined;
      const wallet = f.ports.wallet ?? expect.fail();
      wallet.sign = vi.fn(() => new Promise<Uint8Array>((resolve) => (answer = resolve)));
      const signing = press();
      await vi.advanceTimersByTimeAsync(7_000);
      expect(f.run.state().busy).toBeDefined();
      await vi.advanceTimersByTimeAsync(1_000);
      await signing;
      expect(wallet.sign).toHaveBeenCalledOnce();
      expect(f.run.state().busy).toBeUndefined();
      expect(f.run.state().notice).toBe("This approval expired or was cancelled. Get a fresh price.");
      answer?.(Uint8Array.of(9));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(f.log).not.toContainEqual(
        expect.arrayContaining(["POST", rootPath + (kind === "sale" ? "sell" : "swap")]),
      );
    } finally {
      vi.useRealTimers();
    }
  },
);
