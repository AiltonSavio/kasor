// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DirectBets } from "../src/components/DirectBets";
import type { Market } from "../src/lib/pm/market";

const NOW = 1_000_000;
const market: Market = {
  title: "Will it be even?",
  market: "even",
  start: NOW - 3600,
  end: NOW + 43_200,
  last: NOW - 3600,
  yes: 10_000_000,
  no: 10_000_000,
  liquidity: 120_000,
  winner: 0,
  creator: "creator",
  mint: "currency",
};
const SIGNATURE = "5".repeat(87);
const usdc = (n: number) => BigInt(n) * 1_000_000n;
let node: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const button = (words: string) =>
  [...node.querySelectorAll("button")].find((b) => b.textContent?.includes(words));
const click = (words: string) =>
  act(async () => {
    button(words)?.click();
  });
const show = (balance: bigint | undefined, onBet = vi.fn()) =>
  act(async () =>
    root.render(<DirectBets fixture={{ markets: [market], now: NOW }} balance={balance} onBet={onBet} />),
  );

describe("a wallet betting its own USDC", () => {
  it("a quick bet fills the amount and Place bet sends the pick with that amount", async () => {
    const onBet = vi.fn(async () => ({ placed: true as const, signature: SIGNATURE }));
    await show(usdc(40), onBet);
    await click("Will it be even?");
    await click("Yes");
    await click("$10");
    expect(node.querySelector<HTMLInputElement>(".amount-input")?.value).toBe("10");
    await click("Place bet");
    expect(onBet).toHaveBeenCalledTimes(1);
    const [pick, amount] = onBet.mock.calls[0] as unknown as [{ market: string; side: string }, bigint];
    expect([pick.market, pick.side, amount]).toEqual(["even", "yes", usdc(10)]);
    expect(node.textContent).toContain("Bet placed");
    expect(node.querySelector<HTMLAnchorElement>("a.explorer-icon")?.href).toContain(SIGNATURE);
  });
  it("turns off the quick bets above the wallet's balance", async () => {
    await show(usdc(7));
    await click("Will it be even?");
    await click("Yes");
    expect(["$5", "$10", "$15"].map((w) => button(w)?.disabled)).toEqual([false, true, true]);
  });
  it("says so when a wallet has no USDC", async () => {
    await show(0n);
    expect(node.textContent).toContain("You have no USDC to bet with");
  });
  it("says when the bet may not have landed", async () => {
    const onBet = vi.fn(async () => ({ placed: false as const, maybe: true }));
    await show(usdc(40), onBet);
    await click("Will it be even?");
    await click("No");
    await click("$5");
    await click("Place bet");
    expect(node.textContent).toContain("could not confirm");
  });
});
