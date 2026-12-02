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
/** A window of a phone's width, or one wide enough for the ticket beside the list. */
const window_ = (wide: boolean) =>
  vi.stubGlobal("matchMedia", () => ({
    matches: wide,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window_(false);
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
  it("expands the first market in place on a phone, and puts the ticket beside the list in a wide window", async () => {
    const second = { ...market, market: "odd", title: "Will it be odd?" };
    const render = () =>
      act(async () =>
        root.render(
          <DirectBets fixture={{ markets: [market, second], now: NOW }} balance={usdc(40)} onBet={vi.fn()} />,
        ),
      );
    await render();
    expect(node.querySelector(".pb-panel")).toBeNull();
    expect(node.querySelectorAll(".pb-row-btn")).toHaveLength(1);
    expect(node.querySelector(".pb-row.on .answer-keys")).not.toBeNull();
    await click("Will it be odd?");
    expect(node.querySelector(".pb-row.on .predict-question")?.textContent).toBe("Will it be odd?");
    act(() => root.unmount());
    window_(true);
    root = createRoot(node);
    await render();
    expect(node.querySelectorAll(".pb-row-btn")).toHaveLength(2);
    expect(node.querySelector(".pb-panel .answer-keys")).not.toBeNull();
    expect(node.querySelector(".pb-list .answer-keys")).toBeNull();
  });
  it("turns off the quick bets above the wallet's balance", async () => {
    await show(usdc(7));
    await click("Will it be even?");
    await click("Yes");
    expect(["$5", "$10", "$15", "Max"].map((w) => button(w)?.disabled)).toEqual([false, true, true, false]);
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
  it("says why no bet is possible when the balance is under $1", async () => {
    await show(400_000n);
    expect(node.textContent).toContain("You need at least $1 in USDC to bet. You have $0.40.");
    expect(button("Will it be even?")).toBeUndefined();
  });
  it.each([
    ["a declined or refused bet", async () => ({ placed: false as const, maybe: false })],
    [
      "a bet whose preparation threw",
      async () => {
        throw new Error("The payout changed.");
      },
    ],
  ])("says in one sentence that %s was not placed", async (_name, onBet) => {
    await show(usdc(40), vi.fn(onBet));
    await click("Will it be even?");
    await click("Yes");
    await click("$5");
    await click("Place bet");
    const alerts = [...node.querySelectorAll('[role="alert"]')].map((n) => n.textContent);
    expect(alerts).toEqual(["Your bet was not placed, and nothing was spent."]);
    expect(node.textContent).not.toContain("Bet placed");
  });
  it("clears the failure when the next bet is placed", async () => {
    const onBet = vi
      .fn()
      .mockResolvedValueOnce({ placed: false, maybe: false })
      .mockResolvedValueOnce({ placed: true, signature: SIGNATURE });
    await show(usdc(40), onBet);
    await click("Will it be even?");
    await click("Yes");
    await click("$5");
    await click("Place bet");
    await click("Will it be even?");
    await click("Yes");
    await click("$5");
    await click("Place bet");
    expect(node.querySelector('[role="alert"]')).toBeNull();
    expect(node.textContent).toContain("Bet placed");
  });
  it("keeps the market and side just bet on selected", async () => {
    const second = { ...market, market: "odd", title: "Will it be odd?" };
    const onBet = vi.fn(async () => ({ placed: true as const, signature: SIGNATURE }));
    await act(async () =>
      root.render(
        <DirectBets fixture={{ markets: [market, second], now: NOW }} balance={usdc(40)} onBet={onBet} />,
      ),
    );
    await click("Will it be odd?");
    await act(async () => node.querySelectorAll<HTMLButtonElement>(".answer-key")[1]?.click());
    await click("Place bet");
    expect(onBet).toHaveBeenCalledTimes(1);
    expect(node.querySelector(".pb-row.on .predict-question")?.textContent).toBe("Will it be odd?");
    expect(node.querySelector('.answer-key[aria-pressed="true"] .answer-label')?.textContent).toBe("No");
  });
});

describe("a visitor with no wallet (ticket 97: Predictions is reachable before connecting)", () => {
  it("sees the open markets and their prices, and the bet's button connects a wallet", async () => {
    const connect = vi.fn();
    const onBet = vi.fn();
    await act(async () =>
      root.render(
        <DirectBets
          fixture={{ markets: [market], now: NOW }}
          balance={undefined}
          onBet={onBet}
          connect={connect}
        />,
      ),
    );
    expect(node.textContent).toContain("Will it be even?");
    await click("Will it be even?");
    expect([...node.querySelectorAll(".answer-keys button")].map((b) => b.textContent)).toHaveLength(2);
    expect(node.querySelector(".amount-input")).toBeNull();
    expect(node.textContent).not.toContain("Place bet");
    await click("Connect wallet to bet");
    expect(connect).toHaveBeenCalledTimes(1);
    expect(onBet).not.toHaveBeenCalled();
  });
});
