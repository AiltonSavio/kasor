// @vitest-environment happy-dom
import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { packOf, stashedReveal } from "@/lib/cardData";
import { paymentPorts } from "@/lib/checkoutRun/paymentPorts";
import { openCheckout } from "@/lib/checkoutRun/session";
import { isJustRipped } from "@/lib/justRipped";
import { shelfPorts } from "./helpers/shelf-ports";
import { CARD, stubPackServer } from "./support/packServer";

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ana = { name: "Ana's wallet", address: "Ana", signTransaction: async (tx: Uint8Array) => tx };

it.each([
  ["fails", () => json({ error: "upstream" }, 502)],
  ["has no price for 20 seconds", () => json({ available: false })],
])("plays the reveal of a paid Pack whose Buyback Price read %s, and lands on its Card", async (_, price) => {
  vi.useFakeTimers();
  stubPackServer({ price });
  const f = shelfPorts();
  const ports = paymentPorts(new QueryClient(), ana as never);
  f.io.rip = ports.rip;
  f.io.save = (reveal, wallet) => {
    ports.save(reveal, wallet);
    f.log.push("save");
  };
  const run = openCheckout(f.ports);
  const ripped = run.shelf(f.facts, f.io).rip();
  await vi.advanceTimersByTimeAsync(30_000);
  await ripped;

  expect(f.log).toEqual([
    "address pack",
    "begin pay",
    "reserving",
    "paying",
    "confirming",
    "opening",
    "pricing",
    "save",
    `land pack ${CARD}`,
    "refresh",
  ]);
  // The Card's screen reads the Card and its price itself: it knows the rip and its Pack, and has no reveal to show.
  expect(isJustRipped(sessionStorage, CARD, "Ana")).toBe(true);
  expect(packOf(CARD)).toBe("one");
  expect(stashedReveal(CARD)).toBeUndefined();
  expect(run.state().notice).toBeUndefined();
});
