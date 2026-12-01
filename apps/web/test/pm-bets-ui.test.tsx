// @vitest-environment happy-dom
import { act, type ComponentProps, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PmMarkets } from "../src/components/PmMarkets";
import { formatDeadline } from "../src/lib/borrow";
import type { Market } from "../src/lib/pm/market";
import { buildTitle, ruleFor } from "../src/lib/pm/rules";
import { defaultPredictions } from "../src/lib/ticketAddress";

const NOW = 1_000_000;
const HOUR = 3600;
const TITLE = buildTitle({ kind: "volume", day: "2026-12-01", threshold: 50000 });
const RULE = ruleFor(TITLE, "mainnet");
const make = (id: string, closesIn: number, rule = true): Market => ({
  title: `Will ${id} happen?`,
  market: id,
  start: NOW - HOUR,
  end: NOW + closesIn,
  last: NOW - HOUR,
  yes: 10_000_000,
  no: 10_000_000,
  liquidity: 120_000,
  winner: 0,
  creator: "creator",
  mint: "currency",
  ...(RULE && rule ? { rule: RULE } : {}),
});
type Props = ComponentProps<typeof PmMarkets>;
const props: Props = {
  now: NOW,
  amount: 5_000_000n,
  amountArea: <span>Amount</span>,
  busy: false,
  disabled: false,
  deadlineInfo: (split) => split,
  onSelect: vi.fn(),
  onBuy: vi.fn(),
  onBackToPerps: vi.fn(),
  selection: defaultPredictions,
};
let node: HTMLDivElement;
let root: Root;
function Ticket(extra: Partial<Props> & { markets: Market[] }) {
  const { markets, ...rest } = extra;
  const [selection, onSelect] = useState<Props["selection"]>(defaultPredictions);
  return <PmMarkets {...props} fixture={markets} selection={selection} onSelect={onSelect} {...rest} />;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const render = (el: React.ReactElement) => act(async () => root.render(el));

describe("a market's rule, clock and odds", () => {
  it("a row shows the rule sentence, a link to check it, the time left and both prices", async () => {
    await render(<Ticket markets={[make("a", 3 * HOUR + 12 * 60)]} />);
    const text = node.textContent;
    expect(text).toContain(
      "Yes if more than $50,000 in USDC is paid for packs on 2026-12-01 (00:00 to 24:00 UTC). Otherwise No.",
    );
    expect(text).toContain("Closes in 3h 12m");
    expect(text).toContain("Yes 50.0¢");
    expect(text).toContain("No 50.0¢");
    const link = node.querySelector<HTMLAnchorElement>("a.rule-check");
    expect(link?.href).toBe(RULE?.verifyUrl);
    expect(link?.rel).toContain("noreferrer");
    expect(link?.textContent).toBe("Check it");
    expect(node.querySelectorAll("button a, a button")).toHaveLength(0);
  });
  it("a row shows the closing time as well as the countdown", async () => {
    const m = make("a", 3 * HOUR + 12 * 60);
    await render(<Ticket markets={[m]} />);
    expect(node.querySelector(".predict-chip")?.textContent).toBe(
      `Closes in 3h 12m · ${formatDeadline(BigInt(m.end))}`,
    );
  });
  it("a market with no rule shows no rule line", async () => {
    await render(<Ticket markets={[make("a", 3 * HOUR, false)]} />);
    expect(node.querySelector(".rule-check")).toBeNull();
  });
  it("the chosen market shows the rule, its source, the clock and the odds", async () => {
    await render(<Ticket markets={[make("a", 5 * HOUR)]} />);
    await act(async () => node.querySelector<HTMLButtonElement>(".predict-row")?.click());
    const text = node.textContent;
    expect(text).toContain("Yes if more than $50,000");
    expect(text).toContain("Data from Collector Crypt's treasury account");
    expect(text).not.toMatch(/\.\.|\. \./);
    expect(text).toContain("Closes in 5h 0m");
    expect(node.querySelector("a.rule-check")).not.toBeNull();
    expect(text).toContain("Yes");
  });
});

describe("the 6 hour gap before a Loan's Deadline", () => {
  const deadline = BigInt(NOW + 24 * HOUR);
  const markets = [make("early", 12 * HOUR), make("late", 20 * HOUR)];
  it("mainnet offers only the markets that close 6 hours before the Deadline", async () => {
    await render(<Ticket markets={markets} network="mainnet" deadline={deadline} />);
    expect(node.textContent).toContain("Will early happen?");
    expect(node.textContent).not.toContain("Will late happen?");
  });
  it("says in one sentence when the gap leaves nothing", async () => {
    await render(<Ticket markets={[make("late", 20 * HOUR)]} network="mainnet" deadline={deadline} />);
    expect(node.textContent).toContain("No market closes at least 6 hours before this Loan's Deadline.");
    expect(node.textContent).not.toContain("No markets are open.");
  });
  it("devnet keeps the list and the existing line", async () => {
    await render(<Ticket markets={markets} network="devnet" deadline={deadline} />);
    expect(node.textContent).toContain("Will late happen?");
    expect(node.textContent).not.toContain("No market closes at least");
  });
});
