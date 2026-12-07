// @vitest-environment happy-dom
import { act, type ComponentProps, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PmMarkets } from "../src/components/PmMarkets";
import type { Market } from "../src/lib/pm/market";
import { buildTitle, ruleFor } from "../src/lib/pm/rules";
import { defaultPredictions } from "../src/lib/ticketAddress";
import { createRoot, type Root } from "./helpers/dataRoot";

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

describe("the ticket's markets, drawn as the Predictions screen draws them", () => {
  it("lists each market as the Predictions screen's market card: title, time left, chance and both prices", async () => {
    await render(<Ticket markets={[make("a", 3 * HOUR + 12 * 60), make("b", 4 * HOUR)]} />);
    const cards = node.querySelectorAll("li.mk");
    expect(cards).toHaveLength(2);
    expect(cards[0]?.classList.contains("lead")).toBe(true);
    const first = cards[0]?.textContent;
    expect(first).toContain("Will a happen?");
    expect(first).toContain("Closes in 3h 12m");
    expect(first).toContain("50%chance");
    expect(first).toContain("Yes 50¢");
    expect(first).toContain("No 50¢");
    expect(node.querySelectorAll("li.mk a")).toHaveLength(0);
  });
  it("opens a market from its card, or straight on a side from its Yes or No", async () => {
    await render(<Ticket markets={[make("a", 3 * HOUR)]} />);
    const no = [...node.querySelectorAll<HTMLButtonElement>("li.mk button")].find((b) =>
      b.textContent.startsWith("No"),
    );
    await act(async () => no?.click());
    expect(node.querySelector(".ms-title")?.textContent).toBe("Will a happen?");
    expect(node.querySelector('[aria-pressed="true"]')?.textContent).toMatch(/^No/);
  });
  it("the chosen market shows its screen's head, the short rule in the body and the data source behind Show more", async () => {
    await render(<Ticket markets={[make("a", 5 * HOUR)]} />);
    await act(async () => node.querySelector<HTMLButtonElement>(".mk-open")?.click());
    expect(node.querySelector(".ms-head")).not.toBeNull();
    expect(node.querySelector(".ms-topline")?.textContent).toContain("Closes in 5h 0m");
    expect(node.querySelector(".ms-chance")?.textContent).toBe("50%chance");
    const body = node.querySelector(".ms-rule-text")?.textContent;
    expect(body).toBe(
      "Yes if more than $50,000 in USDC is paid for packs on 2026-12-01 (00:00 to 24:00 UTC). Otherwise No.",
    );
    const more = node.querySelector("details.mk-rule");
    expect(more?.textContent).toContain("Data from Collector Crypt's treasury account");
    expect(node.textContent.replace(more?.textContent ?? "", "")).not.toContain("treasury");
    const link = more?.querySelector<HTMLAnchorElement>("a.rule-check");
    expect(link?.href).toBe(RULE?.verifyUrl);
    expect(link?.rel).toContain("noreferrer");
    expect(link?.textContent).toBe("Check it");
  });
  it("a market with no rule shows no rule line", async () => {
    await render(<Ticket markets={[make("a", 3 * HOUR, false)]} />);
    await act(async () => node.querySelector<HTMLButtonElement>(".mk-open")?.click());
    expect(node.querySelector(".rule-check")).toBeNull();
    expect(node.querySelector(".ms-rule-text")).toBeNull();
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
