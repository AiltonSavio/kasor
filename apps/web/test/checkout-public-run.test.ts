import { expect, it } from "vitest";
import { openCheckout } from "@/lib/checkoutRun/session";
import { checkoutPorts, offer, revealed, sold } from "./helpers/checkout-ports";

it("registers a plain sale before submission and keeps its finalized proceeds once", async () => {
  const f = checkoutPorts();
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  await Promise.all([run.sellUsdc(offer.buyback), run.sellUsdc(offer.buyback)]);
  f.put(sold);
  f.put({ ...sold });
  await Promise.resolve();
  expect(f.requests).toEqual([
    ["GET", "/api/checkout/sessions/pack"],
    [
      "POST",
      "/api/checkout/sessions/pack/sold",
      { signature: "signature", secret: "secret", sellFor: "usdc" },
    ],
    ["GET", "/api/checkout/sessions/pack"],
    ["POST", "/api/checkout/sessions/pack/keep-usdc", { secret: "secret" }],
  ]);
  expect(f.log.filter((x) => x.startsWith("sign"))).toEqual(["sign sale"]);
});
it("keeps once before Borrow", async () => {
  const f = checkoutPorts(revealed);
  const run = openCheckout(f.ports);
  expect(await run.keep()).toBe(true);
  expect(run.state().session?.state).toBe("kept");
  expect(f.requests).toEqual([["POST", "/api/checkout/sessions/pack/keep", { secret: "secret" }]]);
});
it("recovers with one wallet proof and uses the returned secret", async () => {
  const f = checkoutPorts();
  f.ports.cache.forgetSecret();
  const run = openCheckout(f.ports);
  await Promise.all([run.recover(), run.recover()]);
  await run.keep();
  const ask = { wallet: "Ana", payload: JSON.stringify({ action: "recover", id: "pack" }) };
  expect(f.requests).toEqual([
    ["POST", "/api/checkout/pages", ask],
    ["POST", "/api/checkout/pages", { ...ask, message: "challenge", signature: "proof" }],
    ["POST", "/api/checkout/sessions/pack/keep", { secret: "new" }],
  ]);
  expect(f.log).toEqual(["sign proof"]);
});
it("requires fresh terms if Keep USDC fails", async () => {
  const f = checkoutPorts(sold);
  const run = openCheckout(f.ports);
  await run.quote();
  f.ports.server.keepUsdc = async () => {
    throw new Error("Offline");
  };
  await run.keepUsdc();
  expect(run.state().quote).toBeUndefined();
  expect(run.state().notice).toBe("Offline");
});
it("sells a kept Card and approves the swap once after finality", async () => {
  const f = checkoutPorts({ ...revealed, state: "kept" });
  f.two();
  const run = openCheckout(f.ports);
  run.subscribe(() => {});
  await run.sell(offer);
  f.put(sold);
  await new Promise((resolve) => setTimeout(resolve, 0));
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
  expect(f.log.filter((x) => x.startsWith("sign"))).toEqual(["sign sale", "sign swap"]);
});
it("will not start Borrow after a failed Keep, then lets a kept Card proceed without another write", async () => {
  const f = checkoutPorts();
  const run = openCheckout(f.ports);
  const keep = f.ports.server.keep;
  const card = () =>
    run.card({
      card: "otter",
      wallet: "Ana",
      owner: "Ana",
      disconnected: false,
      finding: false,
      settled: true,
    });
  f.ports.server.keep = async () => {
    throw new Error("Offline");
  };
  expect(await card().keepFirst()).toBe(false);
  expect(card().words.notice).toBe("Offline");
  f.ports.server.keep = keep;
  expect(await card().keepFirst()).toBe(true);
  expect(await card().keepFirst()).toBe(true);
  expect(f.requests).toEqual([["POST", "/api/checkout/sessions/pack/keep", { secret: "secret" }]]);
});
it.each(["disconnect", "different wallet", "busy"])(
  "posts automatic Keep USDC once despite %s",
  async (reason) => {
    const f = checkoutPorts();
    const run = openCheckout(f.ports);
    run.subscribe(() => {});
    await run.sellUsdc(offer.buyback);
    if (!f.ports.wallet) throw Error("Missing wallet");
    if (reason === "disconnect") f.ports.wallet.current = () => false;
    if (reason === "different wallet") f.ports.wallet.address = "Ben";
    if (reason === "busy") {
      f.ports.cache.forgetSecret();
      const recovering = run.recover();
      f.ports.cache.saveSecret("pack", "secret");
      f.put(sold);
      await recovering;
    } else f.put(sold);
    expect(f.requests.at(-1)).toEqual([
      "POST",
      "/api/checkout/sessions/pack/keep-usdc",
      { secret: "secret" },
    ]);
    f.put({ ...sold });
    expect(f.requests.filter((x) => JSON.stringify(x).includes("keep-usdc"))).toHaveLength(1);
  },
);
