// @vitest-environment happy-dom
import { act, type ComponentProps, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PmMarkets } from "../src/components/PmMarkets";
import type { Market } from "../src/lib/pm/market";
import { defaultPredictions } from "../src/lib/ticketAddress";
import { createRoot, type Root, withData } from "./helpers/dataRoot";

const market: Market = {
  title: "Will it be even?",
  market: "even",
  start: 100,
  end: 43300,
  last: 100,
  yes: 10000000,
  no: 10000000,
  liquidity: 120000,
  winner: 0,
  creator: "creator",
  mint: "currency",
};
type Props = ComponentProps<typeof PmMarkets>;
const props: Props = {
  now: 200,
  amount: 1000000n,
  amountArea: <span>Amount</span>,
  fee: 10000n,
  deadline: 800n,
  busy: false,
  disabled: false,
  deadlineInfo: (split) => split,
  onSelect: vi.fn(),
  onBuy: vi.fn(),
  onBackToPerps: vi.fn(),
  selection: defaultPredictions,
};
function renderTerms(deadline: bigint) {
  const html = renderToStaticMarkup(
    withData(
      <PmMarkets
        {...props}
        deadline={deadline}
        fixture={[market]}
        selection={{ tab: "predictions", market: "even", side: "yes" }}
      />,
    ),
  );
  const div = document.createElement("div");
  div.innerHTML = html;
  return div.textContent;
}
function Ticket() {
  const [selection, onSelect] = useState<Props["selection"]>(defaultPredictions);
  return <PmMarkets {...props} selection={selection} onSelect={onSelect} />;
}

/** The ticket's market list answers from `read`; a chosen market's chart history is not there (404). */
function stubFeed(read: (url: string) => Promise<Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      url.includes("/history") ? Promise.resolve(new Response(null, { status: 404 })) : read(url),
    ),
  );
}

describe("the pm-AMM prediction ticket", () => {
  it("shows the winning payout and the combined cost, and explains the minimum where the payout is explained", () => {
    const words = renderTerms(800n);
    expect(words).toMatch(/Pays \$1\.\d\d on Yes/);
    expect(words).toMatch(/shares, each paying \$1 if Yes wins\./);
    expect(words).toMatch(/If the price moves first, you get at least \$1\.\d\d\./);
    expect(words).toContain("Fee $0.03 · Repay by");
    expect(words).toContain("Swap fee $0.02, from the bet. Borrow fee $0.01, added to your Loan.");
    expect(words).toContain("Your Loan is due before this market closes.");
    expect(renderTerms(BigInt(market.end))).not.toContain("due before");
    expect(words).toContain("Place bet · $1");
    expect(words).not.toMatch(/You bet|practice|simulated/i);
  });

  let node: HTMLDivElement, root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    vi.setSystemTime(200_000);
    node = document.createElement("div");
    root = createRoot(node);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });
  async function click(words: string) {
    const btn = [...node.querySelectorAll("button")].find((b) => b.textContent.includes(words));
    expect(btn).toBeDefined();
    await act(async () => btn?.click());
  }
  it("keeps the chooser heading and full-width market rows while the feed loads", async () => {
    const feed = Promise.withResolvers<Response>();
    stubFeed(() => feed.promise);
    await act(async () => root.render(<Ticket />));
    const heading = node.querySelector("h2");
    const list = node.querySelector(".pm-markets-list .pb-list-one");
    expect(heading?.textContent).toBe("Choose a market");
    expect(list?.querySelector(".mk.lead")).toBeTruthy();
    expect(list?.querySelector(".mk:not(.lead)")).toBeTruthy();
    expect(list?.querySelector("button, a")).toBeNull();
    await act(async () => feed.resolve(Response.json({ markets: [market] })));
    expect(node.querySelector("h2")).toBe(heading);
    expect(node.querySelector(".pb-list-one")).toBe(list);
    expect(list?.querySelector("button.mk-open")?.textContent).toContain(market.title);
  });
  it("retries an unreadable list and offers Perps when no markets are open", async () => {
    let respond!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockReturnValueOnce(
          new Promise<Response>((resolve) => {
            respond = resolve;
          }),
        )
        .mockResolvedValue(Response.json({ markets: [] })),
    );
    await act(async () => root.render(<Ticket />));
    expect(node.querySelector("[aria-busy=true]")?.getAttribute("aria-label")).toBe("Loading markets");
    expect(node.querySelectorAll(".mk")).toHaveLength(2);
    await act(async () => respond(new Response(null, { status: 503 })));
    expect(node.querySelector('[role="alert"]')?.textContent).toBe("We could not load the markets.");
    await click("Try again");
    expect(node.textContent).toContain("No markets are open right now.");
    expect(node.textContent).not.toContain("Back to Perps");
    expect(node.textContent).not.toContain("Rip a pack");
  });
  it("refuses a click at market close even between price reads", async () => {
    stubFeed(vi.fn().mockResolvedValue(Response.json({ markets: [market] })));
    await act(async () => root.render(<Ticket />));
    await click(market.title);
    await click("Yes");
    vi.setSystemTime(market.end * 1000);
    await click("Place bet");
    expect(props.onBuy).not.toHaveBeenCalled();
    expect(node.textContent).toContain("Your selected market has closed.");
    expect(node.textContent).not.toContain("Place bet");
  });
  it("keeps an open ticket through a failed refresh and waits for fresh prices before placing", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ markets: [market] }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ markets: [market] }));
    stubFeed(read);
    await act(async () => root.render(<Ticket />));
    await click(market.title);
    await click("Yes");
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(node.querySelector("h2")?.textContent).toBe(market.title);
    expect(node.querySelector<HTMLButtonElement>(".place-bet")?.disabled).toBe(true);
    await click("Try again");
    expect(node.querySelector('[aria-pressed="true"]')?.textContent).toMatch(/^Yes/);
    expect(node.querySelector<HTMLButtonElement>(".place-bet")?.disabled).toBe(false);
  });
  it("keeps the chosen question and side at new prices, then returns to the list if that market disappears", async () => {
    const other = { ...market, title: "Will it rain?", market: "rain" };
    const read = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ markets: [market, other] }))
      .mockResolvedValueOnce(Response.json({ markets: [other, { ...market, no: 20000000 }] }))
      .mockResolvedValueOnce(Response.json({ markets: [other] }));
    stubFeed(read);
    await act(async () => root.render(<Ticket />));
    expect(node.textContent).toMatch(/Will it be even\?Closes .*Yes 50¢/);
    await click(market.title);
    expect(node.textContent).not.toMatch(/Amount|Place bet/);
    await click("No");
    expect(node.textContent).toContain("Place bet · $1");
    const selected = () => node.querySelector('[aria-pressed="true"]')?.textContent;
    const before = selected();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(node.querySelector("h2")?.textContent).toBe(market.title);
    expect(selected()).toMatch(/^No/);
    expect(selected()).not.toBe(before);
    await click("Place bet");
    expect(props.onBuy).toHaveBeenCalledWith(
      expect.objectContaining({ market: "even", side: "no", minimum: expect.any(Number) }),
    );
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(node.textContent).toContain("Your selected market has closed.");
    expect(node.textContent).toContain(other.title);
    expect(node.textContent).not.toContain("Place bet");
    await click(other.title);
    expect(node.textContent).not.toMatch(/has closed|Amount/);
  });

  it("places a bet chosen on the market's sheet once, on arrival with that market, side and amount", async () => {
    stubFeed(vi.fn().mockResolvedValue(Response.json({ markets: [market] })));
    const used = vi.fn();
    const at = { tab: "predictions", market: "even", side: "no" } as const;
    await act(async () =>
      root.render(<PmMarkets {...props} selection={at} press={{ amount: 1000000n, used }} />),
    );
    expect(props.onBuy).toHaveBeenCalledTimes(1);
    expect(props.onBuy).toHaveBeenCalledWith(expect.objectContaining({ market: "even", side: "no" }));
    expect(used).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(props.onBuy).toHaveBeenCalledTimes(1);
  });
  it("quotes no bet from the market list saved on the last visit, only from this visit's", async () => {
    const { marketListRead } = await import("../src/lib/data/markets");
    const { newDataClient } = await import("../src/lib/data/client");
    const { restoreSavedVisit, saveVisit } = await import("../src/lib/data/savedVisit");
    const items = new Map<string, string>();
    const store = {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    };
    const last = newDataClient();
    const old = { ...market, yes: 2_000_000, no: 18_000_000 };
    last.setQueryData(marketListRead().queryKey, { markets: [old] }, { updatedAt: Date.now() - 3_600_000 });
    saveVisit(last, store, { version: "v", owner: undefined });
    restoreSavedVisit(root.client, store, { version: "v", owner: undefined });
    let answer: (r: Response) => void = () => undefined;
    stubFeed(() => new Promise<Response>((resolve) => (answer = resolve)));
    const at = { tab: "predictions", market: "even", side: "no" } as const;
    await act(async () =>
      root.render(<PmMarkets {...props} selection={at} press={{ amount: 1000000n, used: vi.fn() }} />),
    );
    expect(props.onBuy).not.toHaveBeenCalled();

    await act(async () => answer(Response.json({ markets: [market] })));
    expect(props.onBuy).toHaveBeenCalledTimes(1);
  });
  it("hands the ticket over without placing when the amount changed or the market is gone", async () => {
    stubFeed(vi.fn().mockResolvedValue(Response.json({ markets: [market] })));
    const used = vi.fn();
    const at = { tab: "predictions", market: "even", side: "yes" } as const;
    await act(async () =>
      root.render(<PmMarkets {...props} selection={at} press={{ amount: 2000000n, used }} />),
    );
    expect(used).toHaveBeenCalledTimes(1);
    expect(props.onBuy).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(node);
    stubFeed(vi.fn().mockResolvedValue(Response.json({ markets: [] })));
    const gone = vi.fn();
    await act(async () =>
      root.render(
        <PmMarkets
          {...props}
          selection={{ ...at, market: "rain" }}
          press={{ amount: 1000000n, used: gone }}
        />,
      ),
    );
    expect(gone).toHaveBeenCalledTimes(1);
    expect(props.onBuy).not.toHaveBeenCalled();
  });
});
