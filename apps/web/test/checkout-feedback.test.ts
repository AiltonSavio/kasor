import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { CheckoutRefused, checkoutApi } from "@/lib/checkout/api";
import type { WindowSession } from "@/lib/checkout/session";
import { openAppCheckout } from "@/lib/checkoutRun/app";
import { appScreen } from "@/lib/checkoutRun/appScreen";
import { issueExpired } from "@/lib/checkoutRun/lifecycle";
import { openCheckout } from "@/lib/checkoutRun/session";
import { saleWords } from "@/lib/checkoutRun/words";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { tokenCheckoutSettling } from "@/lib/data/checkout";
import { checkoutPorts, offer, revealed, sold } from "./helpers/checkout-ports";
import { opened, paid, shelfPorts } from "./helpers/shelf-ports";

const confirming = { ...opened, confirming: { code: "one" } };
it.each([
  [confirming, "Checking your Pack payment"],
  [paid, "Your pack is paid for and opening"],
] as const)("shows the restored %s before the tab lock and Pack list answer", async (session, words) => {
  const f = shelfPorts(session);
  const run = openCheckout(f.ports);
  const shelf = run.shelf({ ...f.facts, heldElsewhere: undefined, packs: undefined }, f.io);
  expect(shelf.recovery?.words).toContain(words);
  expect(shelf.ripButton.disabled).toBe(true);
  await shelf.rip();
  await shelf.sync();
  expect(f.requests).toEqual([]);
  expect(f.log).toEqual([]);
});

it("checks an address with a session before offering Rip, even before hydration", async () => {
  const f = shelfPorts(opened);
  f.ports.cache.current = () => undefined;
  const run = openCheckout(f.ports);
  const shelf = run.shelf({ ...f.facts, hydrated: false }, f.io);
  expect(shelf.recovery?.words).toContain("Checking your Pack payment");
  expect(shelf.ripButton.disabled).toBe(true);
  await shelf.rip();
  expect(run.state().queued).toBeFalsy();
});

it("waits for the first session read even with an unpaid cached copy", async () => {
  const f = shelfPorts(opened);
  const run = openCheckout(f.ports);
  const checking = run.shelf({ ...f.facts, loading: true }, f.io);
  expect(checking.ripButton.disabled).toBe(true);
  await checking.rip();
  expect(run.state().queued).toBeFalsy();
  expect(run.shelf(f.facts, f.io).ripButton.disabled).toBe(false);
});

it("keeps the wait visible through the delivered Card's price read without reporting an error", async () => {
  const f = shelfPorts(paid);
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  const price = Promise.withResolvers<undefined>();
  f.io.price = () => price.promise;
  f.put(revealed);
  const landing = shelf().sync();
  expect(shelf().ripButton.disabled).toBe(true);
  expect(shelf().recovery?.words).toContain("opening");
  expect(shelf().notice).toBeUndefined();
  price.resolve(undefined);
  await landing;
  expect(f.log).toEqual(["begin opening", "save", "land pack otter"]);
});

it("waits for a token price before saying there is no swap", () => {
  const run = openCheckout(checkoutPorts().ports);
  const bar = (settled: boolean) =>
    run.card({ card: "otter", finding: false, disconnected: false, wallet: "Ana", owner: "Ana", settled })
      .words.bar;
  expect(bar(false).note).toBeUndefined();
  expect(bar(true).note).toContain("No swap into this token");
});

it("reserves the tab bar height above the three checkout actions on phones", () => {
  const css = readFileSync(new URL("../src/components/inspection.css", import.meta.url), "utf8");
  const phone = css.match(
    /@media \(max-width: 899px\) \{[^@]*?\.owned-page:has\(\.owned-sell-usdc\):has\(\.owned-keep\)[^{]*\.inspect-slab\s*\{([^}]+)\}/,
  )?.[1];
  expect(phone).toContain("var(--floor)");
  expect(css).toContain(
    ".owned-page:has(.owned-sell-usdc):has(.owned-keep):not(:has(.owned-sale > .two-line))",
  );
});

it("asks for no new price when the wallet changed the transaction it signed", () => {
  expect(issueExpired(new CheckoutRefused("Your wallet changed this sale", 400, "WALLET_CHANGED"))).toBe(
    false,
  );
  expect(issueExpired(new CheckoutRefused("Ask again", 400, "SALE_NOT_ISSUED"))).toBe(true);
});

const renewed = "That price expired. Here is the current one.";
it.each([
  ["sell", "first expired"],
  ["sell", "first mismatched"],
  ["swap", "first expired"],
  ["sell", "clock"],
  ["swap", "clock"],
  ["sell", "SALE_NOT_ISSUED"],
  ["swap", "SWAP_EXPIRED"],
] as const)("explains the App's renewed %s after %s and shows its new minimum", async (move, cause) => {
  const f = checkoutPorts();
  const session: WindowSession = {
    ...(move === "sell" ? revealed : sold),
    app: {
      id: "ben",
      name: "Ben",
      theme: { accent: "red", text: "white", background: "black" },
      depositToken: "mint",
    },
    look: { ribbon: "show", reveal: "rip" },
    returnUrl: "https://ben.test",
  };
  let minimum = 40000000n;
  let inAmount = offer.buyback;
  let first = true;
  const issue = async () => {
    const initial = first;
    first = false;
    if (initial && cause === "first expired") throw new CheckoutRefused("Ask again", 409, "SWAP_EXPIRED");
    const q = await f.ports.server.swapQuote("pack", "secret");
    return {
      ...q,
      session,
      sellFor: initial && cause === "first mismatched" ? ("usdc" as const) : ("token" as const),
      solNeedLamports: 5000,
      quote: { ...q.quote, inAmount, minOut: minimum },
    };
  };
  const refuse = async () => {
    throw new CheckoutRefused("Ask again", 409, cause);
  };
  const run = openAppCheckout({
    ...f.ports,
    server: {
      ...checkoutApi,
      cancelApproval: vi.fn(),
      sellQuote: issue,
      swapQuote: issue,
      sendSale: refuse,
      sendSwap: refuse,
    },
    cache: { ...f.ports.cache, current: () => session, put: vi.fn() },
    announce: vi.fn(),
    tell: vi.fn(),
    select: vi.fn(),
    rip: vi.fn(),
    report: vi.fn(),
  });
  const facts = {
    buyback: offer.buyback,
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
  await run[move](facts);
  if (cause === "first expired") await run[move](facts);
  expect(run.state().notice).toBeUndefined();
  if (cause.startsWith("first")) {
    expect(run.state().quote?.quote.minOut).toBe(minimum);
    return;
  }
  if (cause === "clock") f.advance(120000);
  else await run[move](facts);
  minimum = 39000000n;
  if (move === "sell") inAmount = 32000000n;
  await run[move](facts);
  const screen = appScreen(run.state(), facts, true);
  expect(screen).toMatchObject({
    terms: { amount: minimum },
    ...(move === "sell" ? { error: renewed, buyback: inAmount } : { swap: { error: renewed } }),
  });
  expect(f.log.filter((x) => x === "sign swap")).toHaveLength(cause === "clock" ? 0 : 1);
});

it.each(["clock", "SWAP_EXPIRED", "SWAP_NOT_ISSUED"])(
  "explains a new public swap after %s",
  async (cause) => {
    const f = checkoutPorts(sold);
    const run = openCheckout(f.ports);
    run.subscribe(() => {});
    await run.quote();
    if (cause === "clock") f.advance(61000);
    else {
      f.ports.server.sendSwap = async () => {
        throw new CheckoutRefused("Ask again", 409, cause);
      };
      await run.swap();
    }
    const issue = f.ports.server.swapQuote;
    f.ports.server.swapQuote = async (...args) => {
      const q = await issue(...args);
      return { ...q, quote: { ...q.quote, minOut: 42n } };
    };
    await run.quote();
    expect(run.state()).toMatchObject({ notice: renewed, quote: { quote: { minOut: 42n } } });
  },
);

it.each(["token", "usdc"])("uses the reviewed figures for a replacement sale into %s", async (choice) => {
  const f = checkoutPorts();
  const run = openCheckout(f.ports);
  const higher = { ...offer, about: { ...offer.about, amount: 180_000_000_000n } };
  await run.sell(higher);
  const issue = f.ports.server.sellQuote;
  f.ports.server.sellQuote = async (...args) => {
    const q = await issue(...args);
    return {
      ...q,
      transaction: Uint8Array.of(0, 1),
      quote: { ...q.quote, inAmount: 32_000_000n, outAmount: 150_000_000_000n },
    };
  };
  await run.sell(higher);
  expect(f.log).not.toContain("sign combined");
  const card = run.card({
    card: "otter",
    wallet: "Ana",
    owner: "Ana",
    disconnected: false,
    finding: false,
    settled: true,
    buyback: offer.buyback,
    route: String(higher.about.amount),
    tokenRead: {
      token: { mint: "mint", symbol: "BONK", decimals: 5, name: "Bonk", network: "mainnet" },
      swapsLive: true,
      checkedAt: 0,
      packs: [],
      attribution: ATTRIBUTION,
    },
    worth: {
      mint: "mint",
      symbol: "BONK",
      decimals: 5,
      amount: String(higher.about.amount),
      value: "$31",
      verdict: "can-pay",
      reason: "",
      attribution: ATTRIBUTION,
    },
  });
  const bar = card.words;
  expect(bar.notice).toBe(renewed);
  expect(bar.bar.tokenSale).toMatchObject({ amount: 150_000_000_000n, buyback: 32_000_000n });
  if (choice === "usdc") {
    await card.moves.sell();
    expect(f.log).toContain("submit otter 32000000");
    return;
  }
  await card.moves.sellForToken();
  expect(f.log.filter((x) => x === "sign combined")).toHaveLength(1);
});

it("requires a fresh press when a reviewed combined sale becomes two approvals", async () => {
  const f = checkoutPorts();
  const run = openCheckout(f.ports);
  const higher = { ...offer, about: { ...offer.about, amount: 180_000_000_000n } };
  await run.sell(higher);
  f.advance(61000);
  f.two();
  await run.sell(higher);
  expect(f.log).not.toContain("sign sale");
  const words = saleWords({
    ...run.state(),
    choices: { kind: "choose", canDecide: true },
    offer: higher,
    secret: true,
    finding: false,
    settled: true,
  });
  expect(words.bar.note).toContain("Two approvals");
  expect(words.bar.tokenSale?.amount).toBe(higher.about.amount);
  await run.sell(higher);
  expect(f.log.filter((x) => x === "sign sale")).toHaveLength(1);
});

it.each([confirming, paid])("releases a cached $state checkout on a final refusal", async (session) => {
  const f = shelfPorts(session);
  const run = openCheckout(f.ports);
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  f.facts.error = new CheckoutRefused("No such session.", 404, "NOT_FOUND");
  await shelf().sync();
  expect(shelf().ripButton.disabled).toBe(false);
  expect(shelf().id).toBeUndefined();
  expect(shelf().notice).toBe("No such session.");
  expect(f.log.slice(-2)).toEqual(["fail", "drop"]);
  f.advance(240000);
  expect(shelf().notice).toBe("No such session.");
});

it("stops polling a refused checkout despite retained data", () => {
  const error = new CheckoutRefused("Unavailable", 403, "FORBIDDEN");
  expect(tokenCheckoutSettling(paid, { error })).toBe(false);
});

it("releases the wait at four minutes and lets Check Pack recheck without paying again", async () => {
  const f = shelfPorts(paid);
  f.ports.swapsLive = false;
  const run = openCheckout(f.ports);
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  f.advance(240000);
  f.facts.balance = 0n;
  expect(shelf().ripButton.disabled).toBe(true);
  expect(shelf().recovery?.words).toContain("still opening");
  expect(tokenCheckoutSettling(paid, run.state())).toBe(false);
  shelf().recovery?.check?.();
  await shelf().sync();
  expect(f.log).toEqual(["begin opening", "fail", "begin opening"]);
  expect(f.requests).toEqual([]);
});

it.each([408, 429, 409])(
  "keeps the paid wait on a %i and lands the Card after one payment",
  async (status) => {
    const f = shelfPorts();
    const first = openCheckout(f.ports);
    const rip = f.io.rip;
    f.io.rip = async (...args) => {
      await rip(...args);
      f.put(paid);
      throw new Error("Offline");
    };
    await first.shelf(f.facts, f.io).rip();
    const run = openCheckout(f.ports);
    run.subscribe(() => {});
    const shelf = () => run.shelf(f.facts, f.io);
    await shelf().sync();
    const message = "Too many requests. Please wait 40 seconds and try again.";
    f.facts.error = new CheckoutRefused(message, status, "TOO_MANY");
    await shelf().sync();
    expect(shelf().id).toBe(paid.id);
    expect(shelf().ripButton.disabled).toBe(true);
    expect(shelf().notice).toBe(message);
    expect(tokenCheckoutSettling(paid, f.facts)).toBe(true);
    await shelf().rip();
    f.facts.error = undefined;
    f.put(revealed);
    await shelf().sync();
    expect(f.log.filter((line) => line.startsWith("sign"))).toEqual(["sign payment pack"]);
    expect(f.log.at(-1)).toBe("land pack otter");
  },
);

it("offers Check Pack on time even if the paid Pack is off sale", async () => {
  const f = shelfPorts(paid);
  f.facts.packs = [];
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  await shelf().sync();
  f.advance(240000);
  expect(shelf().ripButton.disabled).toBe(true);
  expect(shelf().recovery?.words).toMatch(/paid.*Check Pack/);
  shelf().recovery?.check?.();
  await shelf().sync();
  expect(tokenCheckoutSettling(paid, run.state())).toBe(true);
  f.put(revealed);
  await shelf().sync();
  expect(f.log).toEqual(["resume pack otter"]);
});

it("explains a declined payment's hold until the server releases it", async () => {
  const f = shelfPorts(opened);
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  const shelf = () => run.shelf(f.facts, f.io);
  const until = new Date(120000);
  const held = { ...opened, confirming: { code: "one", holdUntil: +until } };
  const rip = f.io.rip;
  f.io.rip = async () => {
    f.put(held);
    throw new Error("User rejected the request");
  };
  await shelf().rip();
  await shelf().sync();
  expect(shelf().notice).toContain("You declined in your wallet.");
  expect(shelf().notice).toContain(`held for you until ${until.toLocaleTimeString()}. Try again then.`);
  expect(shelf().ripButton.disabled).toBe(true);
  f.put(opened);
  expect(shelf().notice).not.toContain("held");
  expect(shelf().ripButton.disabled).toBe(false);
  f.io.rip = rip;
  await shelf().rip();
  expect(f.log.at(-2)).toBe("land pack otter");
});

it.each([confirming, paid])(
  "shows a limit inside the $state wait and clears it on recovery",
  async (session) => {
    const f = shelfPorts(session);
    const begin = f.io.begin;
    const problem = vi.fn();
    f.io.begin = (...args) => ({ ...begin(...args), problem });
    const run = openCheckout(f.ports);
    const sync = () => run.shelf(f.facts, f.io).sync();
    await sync();
    f.facts.error = new CheckoutRefused("Too many requests.", 429, "TOO_MANY");
    await sync();
    expect(problem).toHaveBeenLastCalledWith("Too many requests.");
    f.facts.error = undefined;
    await sync();
    expect(problem).toHaveBeenLastCalledWith(undefined);
  },
);
