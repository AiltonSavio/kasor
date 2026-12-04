// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Market } from "../src/lib/pm/market";
import { buildTitle } from "../src/lib/pm/rules";

vi.mock("../src/components/Dialog", () => ({
  Dialog: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));

const { BetSheet } = await import("../src/components/BetSheet");
const { SPEC_LIMITS } = await import("../src/lib/borrow");
type Funding = import("../src/components/useBet").BetFunding;
type BetCard = import("../src/lib/pm/borrowToBet").BetCard;

const NOW = Date.UTC(2026, 11, 1, 15) / 1000;
const market: Market = {
  title: buildTitle({ kind: "volume", day: "2026-12-01", threshold: 12000 }),
  market: "sales",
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
const usdc = (n: number) => BigInt(Math.round(n * 100)) * 10_000n;
let node: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.unstubAllGlobals();
});
const button = (words: string) =>
  [...node.querySelectorAll<HTMLButtonElement | HTMLAnchorElement>("button, a")].find(
    (b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words,
  );
const press = (...labels: string[]) =>
  act(async () => {
    for (const label of labels) (button(label) as HTMLElement | undefined)?.click();
  });
const amount = () => node.querySelector(".bs-amount")?.textContent;

type Props = Partial<Parameters<typeof BetSheet>[0]>;
const show = (props: Props = {}) =>
  act(async () =>
    root.render(
      <BetSheet
        market={market}
        side="yes"
        now={NOW}
        wallet
        balance={usdc(40)}
        connect={vi.fn()}
        onBet={vi.fn()}
        onPlaced={vi.fn()}
        onClose={vi.fn()}
        {...props}
      />,
    ),
  );

describe("the bet sheet (ticket 99, mockup B1)", () => {
  it("names the market and the side at its price, and starts at $5 with what Yes pays", async () => {
    await show();
    expect(node.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe(
      "Packs sold today above $12,000?",
    );
    expect(node.querySelector(".bs-side")?.textContent).toBe("Yes · 50¢");
    expect(node.querySelector(".bs-balance")?.textContent).toBe("Balance $40");
    expect(amount()).toBe("$5");
    expect(node.querySelector(".bs-pays-label")?.textContent).toBe("If Yes wins");
    expect(node.querySelector(".bs-pays-figure")?.textContent).toMatch(/^\$\d+\.\d\d$/);
    expect(button("Place bet · $5")).toBeDefined();
  });
  it("types the amount on the keypad and places the bet with the pick and that amount", async () => {
    const onBet = vi.fn(async () => ({ placed: true as const, signature: SIGNATURE }));
    const onPlaced = vi.fn();
    await show({ onBet, onPlaced });
    await press("Delete", "1", "2", ".", "5");
    expect(amount()).toBe("$12.5");
    await press("Place bet · $12.50");
    expect(onBet).toHaveBeenCalledTimes(1);
    const [pick, sent] = onBet.mock.calls[0] as unknown as [{ market: string; side: string }, bigint];
    expect([pick.market, pick.side, sent]).toEqual(["sales", "yes", usdc(12.5)]);
    expect(onPlaced).toHaveBeenCalledWith(SIGNATURE);
  });
  it("takes a quick amount, and turns off the ones above the balance", async () => {
    await show({ balance: usdc(7) });
    await press("$10");
    expect(amount()).toBe("$5");
    expect(
      ["$5", "$10", "$15", "Max"].map((w) => (button(w) as HTMLButtonElement | undefined)?.disabled),
    ).toEqual([false, true, true, false]);
    await press("Max");
    expect(amount()).toBe("$7");
  });
  it("says how much the wallet is short and where to get more, instead of a bet it cannot place", async () => {
    const getUsdc = vi.fn();
    await show({ balance: usdc(3.2), getUsdc });
    expect(node.querySelector(".bs-check")?.textContent).toBe("You're $1.80 short.");
    expect((button("Place bet · $5") as HTMLButtonElement).disabled).toBe(true);
    await press("Get devnet USDC");
    expect(getUsdc).toHaveBeenCalledTimes(1);
  });
  it("asks for a wallet first, and still shows what the bet would pay", async () => {
    const connect = vi.fn();
    await show({ wallet: false, balance: undefined, connect });
    expect(node.querySelector(".bs-balance")).toBeNull();
    expect(node.querySelector(".bs-pays-figure")).not.toBeNull();
    await press("Connect wallet to bet");
    expect(connect).toHaveBeenCalledTimes(1);
  });
  it("keeps the amount typed before connecting once the wallet connects", async () => {
    await show({ wallet: false, balance: undefined });
    await press("Delete", "1", "2");
    await show({ wallet: true, balance: usdc(40) });
    expect(amount()).toBe("$12");
    expect(button("Place bet · $12")).toBeDefined();
  });
  it.each([
    [
      "was refused",
      async () => ({ placed: false as const, maybe: false }),
      "Your bet was not placed, and nothing was spent.",
    ],
    [
      "may have landed",
      async () => ({ placed: false as const, maybe: true }),
      "We could not confirm your bet. Check your bet on this market before betting again.",
    ],
    [
      "threw while it was prepared",
      async () => {
        throw new Error("The payout changed.");
      },
      "Your bet was not placed, and nothing was spent.",
    ],
  ])("says in one sentence when a bet %s, and keeps the sheet open", async (_name, onBet, said) => {
    const onPlaced = vi.fn();
    await show({ onBet: vi.fn(onBet), onPlaced });
    await press("Place bet · $5");
    expect([...node.querySelectorAll('[role="alert"]')].map((n) => n.textContent)).toEqual([said]);
    expect(onPlaced).not.toHaveBeenCalled();
    expect(node.querySelector('[role="dialog"]')).not.toBeNull();
  });
});

describe("a bet paid with a Loan from a Card", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
  });
  afterEach(() => vi.useRealTimers());
  const card = (address: string, name: string, max: number): BetCard => ({
    reveal: {
      card: { address, name, imageUrl: undefined, insuredValue: undefined, rarity: undefined },
      buyback: usdc(max / 0.9),
      buybackEndsAt: new Date((NOW + 70 * 3600) * 1000),
      packType: "pokemon_25",
    },
    range: { min: usdc(5), max: usdc(max) },
    deadline: BigInt(NOW + 66 * 3600),
  });
  const PIKACHU = card("pikachu", "2019 #33 Pikachu & Zekrom GX PSA 9 Sun & Moon Team Up", 32.13);
  const GOLDEEN = card("goldeen", "2000 #30 Misty's Goldeen PSA 9 Gym Heroes", 10.71);
  function showFunded(borrow = vi.fn(), onBet = vi.fn()) {
    let chosen: string | undefined;
    const funding = (): Funding => ({
      cards: [PIKACHU, GOLDEEN],
      chosen: [PIKACHU, GOLDEEN].find((c) => c.reveal.card.address === chosen),
      pick: (next) => {
        chosen = next.kind === "card" ? next.card : undefined;
        void render();
      },
      limits: SPEC_LIMITS,
      borrow,
    });
    const render = () => show({ funding: funding(), onBet });
    return render();
  }
  const tile = (words: string) =>
    [...node.querySelectorAll<HTMLButtonElement>(".split-pay-source")].find((b) =>
      b.textContent?.includes(words),
    );

  it("offers the wallet and each Card that can borrow, with what each lends, in place of the balance line", async () => {
    await showFunded();
    expect(node.querySelector(".bs-balance")?.textContent).toBe("Or borrow from a Card");
    expect(tile("Wallet")?.textContent).toContain("$40");
    expect(tile("Pikachu")?.textContent).toContain("up to $32.13");
    expect(tile("Goldeen")?.textContent).toContain("up to $10.71");
    expect(tile("Wallet")?.getAttribute("aria-pressed")).toBe("true");
    expect(button("Place bet · $5")).toBeDefined();
  });
  it("with a Card chosen, says what is borrowed and hands the bet to that Card's Borrow, not the wallet", async () => {
    const borrow = vi.fn();
    const onBet = vi.fn();
    await showFunded(borrow, onBet);
    await act(async () => tile("Pikachu")?.click());
    expect(node.querySelector(".split-pay-terms")?.textContent).toMatch(
      /^Borrow \$5\.00 · fee \$0\.05 · repay by /,
    );
    await press("Borrow & bet · $5");
    expect(onBet).not.toHaveBeenCalled();
    expect(borrow).toHaveBeenCalledTimes(1);
    const [chosen, pick, sent] = borrow.mock.calls[0] as [BetCard, { market: string; side: string }, bigint];
    expect([chosen.reveal.card.address, pick.market, pick.side, sent]).toEqual([
      "pikachu",
      "sales",
      "yes",
      usdc(5),
    ]);
  });
  it("refuses an amount the chosen Card cannot borrow, whatever the wallet holds", async () => {
    await showFunded();
    await act(async () => tile("Goldeen")?.click());
    await press("Delete", "1", "2");
    expect(node.querySelector(".bs-check")?.textContent).toBe("This Card can borrow up to $10.71.");
    expect((button("Borrow & bet · $12") as HTMLButtonElement).disabled).toBe(true);
  });
  it("explains what a win pays in two short sentences: the shares and the fee", async () => {
    await show();
    const info = node.querySelector(".bs-pays .info-pop, .bs-pays [role='tooltip'], .bs-pays .info-body");
    const words = (info ?? node.querySelector(".bs-pays"))?.textContent ?? "";
    expect(words).toMatch(/shares, each paying \$1 if Yes wins\. The fee is \$0\.\d\d\./);
    expect(words).not.toMatch(/minimum|price moves|loss pays/);
  });
});
