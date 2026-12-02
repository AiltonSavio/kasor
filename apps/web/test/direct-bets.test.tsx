// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DirectBets } from "../src/components/DirectBets";
import type { Market } from "../src/lib/pm/market";
import { buildTitle } from "../src/lib/pm/rules";

/** 2026-12-01 15:00 UTC. */
const NOW = Date.UTC(2026, 11, 1, 15) / 1000;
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
  it("opens nothing on a phone until a market is tapped, and puts the first market's bet beside the list in a wide window", async () => {
    const second = { ...market, market: "odd", title: "Will it be odd?" };
    const render = () =>
      act(async () =>
        root.render(
          <DirectBets fixture={{ markets: [market, second], now: NOW }} balance={usdc(40)} onBet={vi.fn()} />,
        ),
      );
    await render();
    expect(node.querySelector(".pb-panel")).toBeNull();
    expect(node.querySelector(".answer-keys")).toBeNull();
    await click("Will it be odd?");
    expect(node.querySelector(".mk.on .mk-title")?.textContent).toBe("Will it be odd?");
    expect(node.querySelector(".mk.on .answer-keys")).not.toBeNull();
    act(() => root.unmount());
    window_(true);
    root = createRoot(node);
    await render();
    expect(node.querySelector(".pb-panel .answer-keys")).not.toBeNull();
    expect(node.querySelector(".pb-panel h3")?.textContent).toBe("Will it be even?");
    expect(node.querySelector(".pb-list .answer-keys")).toBeNull();
  });
  it("turns off the quick bets above the wallet's balance", async () => {
    await show(usdc(7));
    await click("Will it be even?");
    await click("Yes");
    expect(["$5", "$10", "$15", "Max"].map((w) => button(w)?.disabled)).toEqual([false, true, true, false]);
  });
  it("still shows the markets to a wallet with no USDC, and offers a way to get some at the bet", async () => {
    const getUsdc = vi.fn();
    await act(async () =>
      root.render(
        <DirectBets
          fixture={{ markets: [market], now: NOW }}
          balance={0n}
          onBet={vi.fn()}
          getUsdc={getUsdc}
        />,
      ),
    );
    expect(node.querySelectorAll(".mk")).toHaveLength(1);
    await click("Will it be even?");
    expect(node.querySelector(".pb-ticket")?.textContent).toContain("You have no USDC to bet with");
    expect(button("Place bet")).toBeUndefined();
    await click("Get devnet USDC");
    expect(getUsdc).toHaveBeenCalledTimes(1);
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
    await click("Will it be even?");
    expect(node.textContent).toContain("You need at least $1 in USDC to bet. You have $0.40.");
    expect(button("Place bet")).toBeUndefined();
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
    expect(node.querySelector(".mk.on .mk-title")?.textContent).toBe("Will it be odd?");
    expect(node.querySelector('.answer-key[aria-pressed="true"] .answer-label')?.textContent).toBe("No");
  });
});

describe("the list of markets (ticket 98)", () => {
  const sales = {
    ...market,
    market: "sales",
    title: buildTitle({ kind: "volume", day: "2026-12-01", threshold: 12000 }),
    start: NOW - 15 * 3600,
    end: NOW + 9 * 3600,
    rule: {
      text: "Yes if more than $12,000 in USDC is paid for packs.",
      source: "the treasury",
      verifyUrl: "https://x",
    },
  };
  const count = {
    ...market,
    market: "count",
    title: buildTitle({ kind: "count", day: "2026-12-01", threshold: 300 }),
    start: NOW - 15 * 3600,
    end: NOW + 3 * 3600,
    yes: 4_000_000,
  };
  const list = (markets: Market[], now = NOW) =>
    act(async () =>
      root.render(<DirectBets fixture={{ markets, now }} balance={usdc(40)} onBet={vi.fn()} />),
    );
  const cards = () =>
    [...node.querySelectorAll(".mk")].map((c) => ({
      title: c.querySelector(".mk-title")?.textContent,
      chance: c.querySelector(".mk-chance")?.textContent,
      sides: [...c.querySelectorAll(".mk-sides button")].map((b) => b.textContent),
    }));

  it("shows each market as a card: its short title, the Yes chance in large figures, and Yes and No with their prices", async () => {
    await list([sales, count]);
    expect(cards()).toEqual([
      { title: "Packs sold today above $12,000?", chance: "50%", sides: ["Yes 50¢", "No 50¢"] },
      { title: "More than 300 packs today?", chance: "66%", sides: ["Yes 66¢", "No 34¢"] },
    ]);
    expect(node.querySelector(".mk.lead .mk-title")?.textContent).toBe("Packs sold today above $12,000?");
    expect(node.querySelector(".mk .mk-meta")?.textContent).toBe("Closes in 9h 0m");
  });
  it("keeps the rules and the on-chain question out of the list", async () => {
    await list([sales, count]);
    expect(node.textContent).not.toContain("Check it");
    expect(node.textContent).not.toContain(sales.rule.text);
    expect(node.textContent).not.toContain(sales.title);
  });
  it("opens a market's bet with the side tapped on its card already chosen", async () => {
    await list([sales, count]);
    const no = node.querySelectorAll(".mk")[1]?.querySelectorAll<HTMLButtonElement>(".mk-sides button")[1];
    await act(async () => no?.click());
    expect(node.querySelector(".mk.on .mk-title")?.textContent).toBe("More than 300 packs today?");
    expect(node.querySelector('.answer-key[aria-pressed="true"] .answer-label')?.textContent).toBe("No");
  });
  it("narrows the list with a chip, and offers all again when a chip has none", async () => {
    await list([sales, count]);
    const chips = [...node.querySelectorAll(".chips button")].map((b) => b.textContent);
    expect(chips).toEqual(["All", "Closing soon", "Sales", "Packs", "New"]);
    await click("Packs");
    expect(cards().map((c) => c.title)).toEqual(["More than 300 packs today?"]);
    expect(node.querySelector('.chips button[aria-pressed="true"]')?.textContent).toBe("Packs");
    await click("New");
    expect(cards()).toEqual([]);
    expect(node.textContent).toContain("No new markets right now.");
    await click("Show all");
    expect(cards()).toHaveLength(2);
  });
  it("judges Closing soon when it is tapped, so no card leaves the list while the Player reads", async () => {
    const later = {
      ...count,
      market: "later",
      title: buildTitle({ kind: "count", day: "2026-12-01", threshold: 900 }),
      end: NOW + 8 * 3600,
    };
    await list([count, later]);
    await click("Closing soon");
    expect(cards().map((c) => c.title)).toEqual(["More than 300 packs today?"]);
    // two and a half hours on, the later market has under 6 hours left, but the list the Player chose stays as it was
    await list([count, later], NOW + 2.5 * 3600);
    expect(cards().map((c) => c.title)).toEqual(["More than 300 packs today?"]);
    await click("Closing soon");
    expect(cards().map((c) => c.title)).toEqual(["More than 300 packs today?", "More than 900 packs today?"]);
  });
  it("opens the wide panel on the first market under the chosen chip", async () => {
    window_(true);
    await list([sales, count]);
    expect(node.querySelector(".pb-panel h3")?.textContent).toBe("Packs sold today above $12,000?");
    await click("Packs");
    expect(node.querySelector(".pb-panel h3")?.textContent).toBe("More than 300 packs today?");
  });
  it("shows the Yes and No coins, one sentence and the main way to the packs when no market is open", async () => {
    await list([]);
    const coins = [...node.querySelectorAll<HTMLImageElement>(".mk-empty-coins img")].map((i) =>
      i.getAttribute("src"),
    );
    expect(coins).toEqual(["/guide/coin-no.webp", "/guide/coin-yes.webp"]);
    expect(node.querySelector('[role="status"]')?.textContent).toBe("No markets are open right now.");
    const way = node.querySelector<HTMLAnchorElement>('a[href="/"]');
    expect([way?.textContent, way?.classList.contains("primary")]).toEqual(["Rip a pack", true]);
    expect(node.querySelector(".chips")).toBeNull();
  });
  it("refreshes prices in place: the same cards, in the same order, with the new figures", async () => {
    await list([sales, count]);
    const before = [...node.querySelectorAll(".mk")];
    await list([sales, { ...count, yes: 10_000_000 }]);
    const after = [...node.querySelectorAll(".mk")];
    expect(after).toHaveLength(2);
    expect(after.every((card, i) => card === before[i])).toBe(true);
    expect(cards()[1]?.chance).toBe("50%");
  });
});

describe("a Player with no wallet (ticket 97: Predictions is reachable before connecting)", () => {
  it("sees the open markets and their prices, and the bet's button connects a wallet", async () => {
    const connect = vi.fn();
    await act(async () =>
      root.render(<DirectBets fixture={{ markets: [market], now: NOW }} connect={connect} />),
    );
    expect(node.textContent).toContain("Will it be even?");
    await click("Will it be even?");
    expect(node.querySelectorAll(".answer-keys button")).toHaveLength(2);
    expect(node.querySelector(".amount-input")).toBeNull();
    expect(node.textContent).not.toContain("Place bet");
    await click("Connect wallet to bet");
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
