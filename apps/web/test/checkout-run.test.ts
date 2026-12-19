import { expect, it, onTestFinished, vi } from "vitest";
import { CheckoutRefused, tokenCheckoutApi } from "@/lib/checkout/api";
import { openCheckout } from "@/lib/checkoutRun/session";
import { saleWords } from "@/lib/checkoutRun/words";
import { checkoutPorts, offer, revealed, sold } from "./helpers/checkout-ports";

it("signs only the combined transaction and waits for the server's receipt", async () => {
  const f = checkoutPorts();
  const run = openCheckout(f.ports);
  await run.sell(offer);
  expect(f.log).toEqual(["read", "owner", "sell-quote", "sign combined", "sell", "refresh"]);
  expect(run.state().session?.salePending).toBe("signature");
  expect(f.requests).toEqual([
    ["GET", "/api/checkout/sessions/pack"],
    ["POST", "/api/checkout/sessions/pack/sell-quote", { secret: "secret" }],
    [
      "POST",
      "/api/checkout/sessions/pack/sell",
      { secret: "secret", approvalId: "approval", signedTransaction: "Cg==" },
    ],
    ["GET", "/api/checkout/sessions/pack"],
  ]);
});

function visit(initial = revealed) {
  const f = checkoutPorts(initial);
  const run = openCheckout(f.ports);
  const leave = run.subscribe(() => {});
  return { ...f, run, leave };
}
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const decline = async () => {
  throw Object.assign(new Error("User rejected the request."), { code: 4001 });
};
it("reports a fallback sale before submitting and approves the swap once on finality", async () => {
  const f = visit();
  f.two();
  await f.run.sell(offer);
  expect(f.log).toEqual([
    "read",
    "owner",
    "sell-quote",
    "sign sale",
    "sold",
    "submit otter 31000000",
    "refresh",
  ]);
  f.put(sold);
  f.put({ ...sold });
  await settle();
  expect(f.log.slice(7)).toEqual(["swap-quote", "sign swap", "swap"]);
  expect(f.requests).toEqual([
    ["GET", "/api/checkout/sessions/pack"],
    ["POST", "/api/checkout/sessions/pack/sell-quote", { secret: "secret" }],
    [
      "POST",
      "/api/checkout/sessions/pack/sold",
      { signature: "signature", secret: "secret", sellFor: "token" },
    ],
    ["GET", "/api/checkout/sessions/pack"],
    ["POST", "/api/checkout/sessions/pack/swap-quote", { secret: "secret" }],
    [
      "POST",
      "/api/checkout/sessions/pack/swap",
      { secret: "secret", approvalId: "approval", signedTransaction: "DA==" },
    ],
  ]);
});
it("resumes a pending signature without signing again, and leaves the swap for a fresh tap", async () => {
  const f = visit();
  f.two();
  await f.run.sell(offer);
  f.leave();
  const resumed = openCheckout(f.ports);
  resumed.subscribe(() => {});
  await resumed.sell(offer);
  f.put(sold);
  await settle();
  expect(resumed.state().session).toEqual(sold);
  expect(f.log.slice(7)).toEqual([]);
  await resumed.quote();
  expect(f.log.slice(7)).toEqual(["swap-quote"]);
});
it("keeps the Card on wallet refusal", async () => {
  const f = visit();
  if (f.ports.wallet) f.ports.wallet.sign = decline;
  await f.run.sell(offer);
  expect(f.run.state().notice).toBe("You declined in your wallet. You still hold the Card.");
  expect(f.log).toEqual(["read", "owner", "sell-quote", "refresh"]);
  expect(f.requests).toContainEqual([
    "POST",
    "/api/checkout/sessions/pack/cancel-approval",
    { secret: "secret", approvalId: "approval" },
  ]);
  await f.run.sell(offer);
  expect(f.log.filter((entry) => entry === "sell-quote")).toHaveLength(2);
});
it("a short combined quote needs a second tap", async () => {
  const f = visit();
  const higher = { ...offer, about: { ...offer.about, amount: 180_000_000_000n } };
  await f.run.sell(higher);
  expect(f.run.state().notice).toMatchObject({ shown: higher.about.amount, pays: offer.about.amount });
  expect(f.log).not.toContain("sign combined");
  await f.run.sell(higher);
  expect(f.log.filter((x) => x.startsWith("sign"))).toEqual(["sign combined"]);
});
it("does not fall back on a route refusal", async () => {
  const f = visit();
  f.ports.server.sellQuote = async () => {
    throw new CheckoutRefused("No route can take this sale right now.", 503, "NO_SWAP");
  };
  await f.run.sell(offer);
  expect(f.log).toEqual(["read", "owner", "refresh"]);
  expect(f.run.state().notice).toBe("No route can take this sale right now.");
});
it.each([
  ["sale", revealed, "sellQuote", "sell-quote"],
  ["swap", sold, "swapQuote", "swap-quote"],
] as const)(
  "says to try again shortly when quotes are busy for the %s, and asks again on the next tap",
  async (_, at, port, asked) => {
    const f = visit(at);
    const words = "Too many requests. Please wait 12 seconds and try again.";
    const ask = () => (port === "sellQuote" ? f.run.sell(offer) : f.run.quote());
    const original = f.ports.server[port];
    f.ports.server[port] = async () => {
      throw new CheckoutRefused(words, 429, "QUOTES_BUSY");
    };
    await ask();
    expect(f.run.state().notice).toBe(words);
    f.ports.server[port] = original as never;
    await ask();
    expect(f.log.filter((x) => x.endsWith("-quote"))).toEqual([asked]);
  },
);
it("cancels a declined swap without asking twice", async () => {
  const f = visit();
  f.two();
  await f.run.sell(offer);
  if (f.ports.wallet) f.ports.wallet.sign = decline;
  f.put(sold);
  await settle();
  expect(f.run.state().notice).toBe("You declined in your wallet. Your USDC is still in it.");
  expect(f.run.state().quote).toBeUndefined();
  expect(f.requests).toContainEqual([
    "POST",
    "/api/checkout/sessions/pack/cancel-approval",
    { secret: "secret", approvalId: "approval" },
  ]);
  expect(f.log.slice(7)).toEqual(["swap-quote", "refresh"]);
});
it("expires a quote and asks again only on request", async () => {
  const f = visit(sold);
  await f.run.quote();
  f.advance(61000);
  expect(f.run.state().notice).toBe(
    "The quote expired. Your USDC is still in your wallet. Get a fresh quote to swap.",
  );
  await f.run.swap();
  expect(f.log).toEqual(["swap-quote"]);
  await f.run.quote();
  await f.run.swap();
  expect(f.log).toEqual(["swap-quote", "swap-quote", "sign swap", "swap"]);
});
it.each([
  ["SWAP_EXPIRED", "The quote expired. Your USDC is still in your wallet. Get a fresh quote to swap."],
  ["SWAP_REFUSED", "The route moved. Your USDC is still in your wallet."],
])("offers a fresh quote after %s", async (code, notice) => {
  const f = visit(sold);
  f.ports.server.sendSwap = async () => {
    throw new CheckoutRefused("The route moved.", 409, code);
  };
  await f.run.quote();
  await f.run.swap();
  expect(f.run.state()).toMatchObject({ notice, quote: undefined });
  expect(f.log).toEqual(["swap-quote", "sign swap", "refresh"]);
});
it("explains a sent swap that did not land", () => {
  const f = visit({ ...sold, swapPending: "swap-signature" });
  f.put(sold);
  expect(f.run.state().notice).toBe(
    "The swap did not go through. Your USDC is still in your wallet. Get a fresh quote to try again.",
  );
});
it.each([
  [revealed, false, true, undefined],
  [
    revealed,
    true,
    true,
    "Two approvals: the sale, then the swap. If the swap fails you hold the USDC and can swap again.",
  ],
  [{ ...revealed, salePending: "signature" }, true, false, undefined],
  [sold, false, false, undefined],
] as const)("sale buttons and words for %o with fallback %s", (session, twoApprovals, enabled, note) => {
  const f = visit(session);
  const words = saleWords({
    ...f.run.state(),
    twoApprovals,
    choices: session.salePending
      ? { kind: "selling" }
      : session.sale
        ? { kind: "sold" }
        : { kind: "choose", canDecide: true },
    offer: session.sale || session.salePending ? undefined : offer,
    settled: true,
    finding: false,
    secret: true,
  });
  expect(words.bar).toMatchObject({ canDecide: enabled, note, busy: enabled ? undefined : "selling" });
  expect(words.bar.tokenSale?.amount).toBe(enabled ? offer.about.amount : undefined);
});

it("never opens a wallet after leaving while the fallback quote was being prepared", async () => {
  const f = visit();
  f.two();
  await f.run.sell(offer);
  f.put(sold);
  f.leave();
  await settle();
  expect(f.log.slice(7)).toEqual(["swap-quote"]);
});

it("a lost acknowledgement cannot cause another approval while the server holds the signature", async () => {
  const f = visit();
  const send = f.ports.server.sendSale;
  f.ports.server.sendSale = async (...args) => {
    const pending = await send(...args);
    f.ports.cache.read = async () => pending;
    throw new Error("Answer lost");
  };
  await f.run.sell(offer);
  await f.run.sell(offer);
  expect(f.log.filter((line) => line.startsWith("sign"))).toEqual(["sign combined"]);
  expect(f.log.filter((line) => line === "sell")).toHaveLength(1);
});

it("stops when fresh ownership differs and ignores a simultaneous second tap", async () => {
  const f = visit();
  f.ports.chain.owner = async () => "Ben";
  await Promise.all([f.run.sell(offer), f.run.sell(offer)]);
  expect(f.log).toEqual(["read", "refresh"]);
});

it("choosing the token after a failed USDC sale cancels the earlier Keep", async () => {
  const f = visit();
  f.run.whenProceedsArrive(() => f.log.push("keep"));
  f.two();
  await f.run.sell(offer);
  f.put(sold);
  await settle();
  expect(f.log.slice(7)).toEqual(["swap-quote", "sign swap", "swap"]);
});

it("leaving during a combined quote ends the visit before signing", async () => {
  const f = visit();
  const quote = f.ports.server.sellQuote;
  f.ports.server.sellQuote = async (...args) => {
    const issued = await quote(...args);
    f.leave();
    return issued;
  };
  await f.run.sell(offer);
  expect(f.log).toEqual(["read", "owner", "sell-quote", "refresh"]);
});

/** Record the requests made by the browser API, including rejected requests. */
function recordSalePosts(initial: typeof revealed, refusal?: string) {
  const f = checkoutPorts(initial);
  f.ports.server = tokenCheckoutApi;
  const posts: unknown[] = [];
  const run = openCheckout(f.ports);
  const leave = run.subscribe(() => {});
  onTestFinished(() => {
    leave();
    vi.unstubAllGlobals();
  });
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    posts.push([init.method, path, JSON.parse(String(init.body))]);
    if (path.endsWith(refusal === "NO_SWAP" ? "/sell-quote" : "/swap") && refusal) {
      return Response.json({ code: refusal, error: "The route moved." }, { status: 409 });
    }
    if (path.endsWith("-quote"))
      return Response.json({
        session: initial,
        approvalId: "approval",
        transaction: btoa("tx"),
        quote: {
          inAmount: String(offer.buyback),
          outAmount: String(offer.about.amount),
          minOut: "1",
          validUntil: "100",
          validForSecs: 60,
          feeLamports: 5000,
        },
      });
    return Response.json({ session: { ...initial, salePending: "signature" } }, { status: 202 });
  });
  return { run, posts, advance: f.advance };
}

const sellQuotePost = ["POST", "/api/checkout/sessions/pack/sell-quote", { secret: "secret" }];
const signedBody = { secret: "secret", approvalId: "approval", signedTransaction: "fg==" };
it("posts only a second quote and its signed sale after a short price", async () => {
  const { run, posts } = recordSalePosts(revealed);
  const higher = { ...offer, about: { ...offer.about, amount: 180_000_000_000n } };
  await run.sell(higher);
  expect(posts).toEqual([sellQuotePost]);
  await run.sell(higher);
  expect(posts).toEqual([
    sellQuotePost,
    ["POST", "/api/checkout/sessions/pack/sell-quote", { secret: "secret", approvalId: "approval" }],
    ["POST", "/api/checkout/sessions/pack/sell", signedBody],
  ]);
});
it("posts only the combined quote when the route is refused", async () => {
  const { run, posts } = recordSalePosts(revealed, "NO_SWAP");
  await run.sell(offer);
  expect(posts).toEqual([sellQuotePost]);
});
it.each(["SWAP_REFUSED", "SWAP_EXPIRED"])("posts exactly the issued swap once on %s", async (code) => {
  const { run, posts } = recordSalePosts(sold, code);
  await run.quote();
  await run.swap();
  expect(posts).toEqual([
    ["POST", "/api/checkout/sessions/pack/swap-quote", { secret: "secret" }],
    ["POST", "/api/checkout/sessions/pack/swap", signedBody],
  ]);
});

it("does not submit a locally expired swap before asking for a new quote", async () => {
  const { run, posts, advance } = recordSalePosts(sold);
  await run.quote();
  advance(61000);
  await run.swap();
  await run.quote();
  const quote = ["POST", "/api/checkout/sessions/pack/swap-quote", { secret: "secret" }];
  expect(posts).toEqual([quote, quote]);
});

it.each(["revealed", "kept"] as const)(
  "session refresh during %s signing does not issue a second sale",
  async (state) => {
    const f = visit({ ...revealed, state });
    const wallet = f.ports.wallet ?? expect.fail();
    const sign = wallet.sign;
    wallet.sign = async (bytes) => {
      f.advance(10_000);
      f.put({ ...revealed, state });
      await f.run.sell(offer);
      return sign(bytes);
    };
    await f.run.sell(offer);
    expect(f.log).toEqual(["read", "owner", "sell-quote", "sign combined", "sell", "refresh"]);
    f.leave();
  },
);

it.each(["timeout", "404"])("still asks the public server to Keep after cancel %s", async (failure) => {
  const f = visit();
  await f.run.sell({ ...offer, about: { ...offer.about, amount: 180_000_000_000n } });
  expect(f.run.state().reviewedSale?.approvalId).toBe("approval");
  vi.useFakeTimers();
  try {
    const cancel = vi.fn(async () => {
      if (failure === "404") throw new CheckoutRefused("Not found", 404, undefined);
      await new Promise(() => {});
    });
    f.ports.server.cancelApproval = cancel;
    const keep = vi.spyOn(f.ports.server, "keep");
    const keeping = f.run.keep();
    await vi.advanceTimersByTimeAsync(2000);
    expect(cancel).toHaveBeenCalledOnce();
    expect(keep).toHaveBeenCalledExactlyOnceWith("pack", "secret");
    expect(await keeping).toBe(true);
    expect(f.run.state().session?.state).toBe("kept");
  } finally {
    vi.useRealTimers();
    f.leave();
  }
});

/** Ana presses, her wallet never answers, and the approval Kasor handed her runs out 60 seconds after it was issued. */
function silentWallet(initial: typeof revealed) {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const f = visit(initial);
  f.ports.clock.now = () => Date.now();
  const wallet = f.ports.wallet ?? expect.fail();
  let answer: ((signed: Uint8Array) => void) | undefined;
  wallet.sign = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  // The release must not wait on the server acknowledging the cancel.
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  f.ports.server.cancelApproval = cancel;
  return { ...f, cancel, answer: (signed: Uint8Array) => answer?.(signed) };
}

it.each([
  ["sale", revealed, "sell"],
  ["swap", sold, "swap"],
] as const)(
  "a %s the wallet never answers frees the checkout at the approval's expiry, and its late signature is never sent",
  async (_, initial, sent) => {
    const f = silentWallet(initial);
    if (sent === "swap") {
      await f.run.quote();
      // Ana reads the quote for 45 of its 60 seconds before pressing.
      await vi.advanceTimersByTimeAsync(45_000);
    }
    const press = sent === "sell" ? f.run.sell(offer) : f.run.swap();
    await settle();
    expect(f.run.state().busy).toBe(sent === "sell" ? "selling" : "swapping");
    await vi.advanceTimersByTimeAsync(sent === "sell" ? 59_000 : 14_000);
    expect(f.run.state().busy).toBeDefined();
    await vi.advanceTimersByTimeAsync(1_000);
    await press;
    expect(f.run.state().busy).toBeUndefined();
    expect(f.run.state().notice).toBe("This approval expired or was cancelled. Get a fresh price.");
    expect(f.cancel).toHaveBeenCalledExactlyOnceWith("pack", "secret", "approval");
    f.answer(Uint8Array.of(9));
    await settle();
    expect(f.log).not.toContain(sent);
    if (sent === "sell") expect(await f.run.keep()).toBe(true);
    else expect(await f.run.keepUsdc()).toBe(true);
  },
);

it.each([
  [59_999, true],
  [60_000, false],
])(
  "a signature that arrives %i ms after the sale was issued, before any timer runs, is sent: %s",
  async (late, sends) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const f = visit();
    f.ports.clock.now = () => Date.now();
    const wallet = f.ports.wallet ?? expect.fail();
    // A phone that left the tab for the wallet app: its timers ran late, the clock did not.
    wallet.sign = async () => {
      vi.setSystemTime(Date.now() + late);
      return Uint8Array.of(10);
    };
    await f.run.sell(offer);
    expect(f.log.includes("sell")).toBe(sends);
    if (!sends)
      expect(f.run.state().notice).toBe("This approval expired or was cancelled. Get a fresh price.");
  },
);

it("a reviewed lower price, confirmed with only seconds left, frees the checkout when those seconds run out", async () => {
  const f = silentWallet(revealed);
  const higher = { ...offer, about: { ...offer.about, amount: 180_000_000_000n } };
  const sellQuote = f.ports.server.sellQuote;
  let issued = Date.now();
  f.ports.server.sellQuote = async (...args) => {
    const issue = await sellQuote(...args);
    issue.quote.validForSecs = Math.floor((issued + 60_000 - Date.now()) / 1000);
    return issue;
  };
  issued = Date.now();
  await f.run.sell(higher);
  expect(f.run.state().reviewedSale?.approvalId).toBe("approval");
  // Ana reads the lower price for 50 seconds, then confirms it.
  await vi.advanceTimersByTimeAsync(50_000);
  const press = f.run.sell(higher);
  await vi.advanceTimersByTimeAsync(10_000);
  await press;
  expect(f.run.state().busy).toBeUndefined();
  expect(f.run.state().notice).toBe("This approval expired or was cancelled. Get a fresh price.");
  expect(f.log).not.toContain("sell");
});
