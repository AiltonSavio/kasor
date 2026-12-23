// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../src/components/Toasts";
import { arriveAt, arrivedAt, EarlierSeat } from "../src/lib/packSplit/paidSeat";
import { gradeSplit, NOW } from "./fixtures/pack-split";
import { createRoot } from "./helpers/dataRoot";

const CARLA = "Ca11a111111111111111111111111111111111111111";
let split = gradeSplit();
let packs: unknown[] = [];
const ripped = vi.fn((_: unknown) => null);
vi.mock("../src/components/SplitRip", () => ({ SplitRip: (props: unknown) => ripped(props) }));
let root: ReturnType<typeof createRoot>;
const join = vi.fn(async () => "sig");
const move = vi.fn(async (..._: unknown[]) => "sig");
const replace = vi.fn();
class MoveUnsure extends Error {}
/** The other Split as it is read after a move that could not be confirmed. */
let target: ReturnType<typeof gradeSplit> | null = null;
let filling: ReturnType<typeof gradeSplit>[] = [];

vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: { address: CARLA, name: "Test", signTransaction: vi.fn() },
    restoring: false,
    openConnect: vi.fn(),
  }),
}));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));
vi.mock("../src/lib/data/splits", () => ({
  useSplit: () => ({ split, now: NOW, refresh: vi.fn(async () => undefined) }),
  splitRead: (address: string) => ({ queryKey: ["split", address], queryFn: async () => target }),
  useFillingSplits: (code?: string) => ({ filling: code ? filling : [], now: NOW }),
}));
vi.mock("../src/lib/data/packs", () => ({ usePackList: () => ({ packs }) }));
vi.mock("../src/lib/packSplit/client", () => ({
  joinSplitWithWallet: join,
  moveSplitWithWallet: move,
  MoveUnsure,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const { SplitPage } = await import("../src/components/SplitPage");

const asked: string[] = [];
let node: HTMLDivElement;
const button = (name: string) =>
  [...node.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  split = gradeSplit();
  asked.length = 0;
  join.mockClear();
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return Response.json({ error: "Not read in this test." }, { status: 503 });
  });
  node = document.createElement("div");
  root = createRoot(node);
  await act(async () => root.render(<SplitPage split={split.address} />));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe("a shared split's page pays a seat with a token", () => {
  it("asks for the seat after Pay with another token, then opens the token sheet for that seat's whole price", async () => {
    await act(async () => button("Pay with another token ›")?.click());
    expect(node.textContent).toContain("Tap the seat you want to pay with a token.");
    await act(async () => button("Take PSA 8 or lower for $2.83")?.click());
    expect(join).not.toHaveBeenCalled();
    const verdicts = new URL(asked.find((u) => u.startsWith("/api/tokens/verdicts")) ?? "", "http://x");
    expect(verdicts.searchParams.get("wallet")).toBe(CARLA);
    expect(verdicts.searchParams.get("due")).toBe("2830000");
    expect(verdicts.searchParams.get("cover")).toBe("whole");
    expect(node.textContent).toContain("Pay your seat with a token");
  });

  it("still takes a seat in USDC with one tap, and Cancel goes back to that", async () => {
    await act(async () => button("Pay with another token ›")?.click());
    await act(async () => button("Cancel")?.click());
    await act(async () => button("Take Not PSA for $5.78")?.click());
    expect(join).toHaveBeenCalledWith(expect.objectContaining({ address: CARLA }), split, 3);
    expect(asked.some((u) => u.startsWith("/api/tokens/verdicts"))).toBe(false);
  });
});

it("keeps a submitted seat pending until its holder is confirmed by the Split", async () => {
  await act(async () => button("Take Not PSA for $5.78")?.click());
  expect(node.textContent).not.toContain("One winner");
  expect(node.textContent).toContain("Pending");
  expect(node.textContent).not.toContain("Your answer");
  expect(button("Take PSA 8 or lower for $2.83")?.disabled).toBe(true);
  split = gradeSplit({ answers: split.answers.map((a, i) => (i === 3 ? { ...a, holder: CARLA } : a)) });
  await act(async () => root.render(<SplitPage split={split.address} />));
  expect(node.textContent).not.toContain("Pending");
  expect(node.querySelector(".mine")?.textContent).toContain("Not PSA$5.78Your answer");
});

it("shows the actual result with no pack available to rip", async () => {
  split = gradeSplit({
    state: "Closed",
    answers: split.answers.map((a, i) => (i === 1 ? { ...a, holder: CARLA } : a)),
    outcome: { answer: 1, rarity: "Epic", card: "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V" },
  });
  await act(async () => root.render(<SplitPage split={split.address} />));
  expect(node.querySelector(".split-result:not(.waiting)")?.textContent).toContain("Your answer · PSA 9");
  expect(node.querySelector(".split-reveal .has-ring")).toBeTruthy();
  expect(node.querySelector<HTMLElement>(".split-reveal")?.style.getPropertyValue("--tier")).toBe("#c39af5");
  expect(node.querySelector(".split-verdict")?.textContent).toBe("Yours");
});

it("returns a losing Player to discovery without offering another standalone Split", async () => {
  split = gradeSplit({
    state: "Closed",
    outcome: { card: "So11111111111111111111111111111111111111112", answer: 0 },
    answers: split.answers.map((seat, i) => (i === 1 ? { ...seat, holder: CARLA } : seat)),
  });
  await act(async () => root.render(<SplitPage split={split.address} />));
  expect(node.textContent).toContain("Not this time");
  expect(node.querySelector('a[href="/"]')?.textContent).toContain("Find a token");
});

it("keeps the original token return on refund and closed receipts without offering a new Loan", async () => {
  const context = {
    network: "devnet",
    page: "c".repeat(32),
    mint: CARLA,
    revision: 2,
    source: "button",
  } as const;
  for (const state of ["Refunding", "Closed"] as const) {
    split = gradeSplit({
      context,
      state,
      machine: "pokemon_25",
      answers: split.answers.map((a, i) => (i === 1 ? { ...a, holder: CARLA } : a)),
      ...(state === "Closed" ? { outcome: { answer: 1, card: CARLA } } : {}),
    });
    await act(async () => root.render(<SplitPage split={split.address} />));
    expect(node.textContent).not.toContain("Borrow");
    expect(
      node.querySelector(`a[href="/tokens/${CARLA}?pack=pokemon_25&source=button"]`)?.textContent,
    ).toContain("Back to Packs");
  }
});

it("a token Split invite keeps USDC seats without advertising an unavailable swap", async () => {
  split = gradeSplit({
    context: { network: "devnet", page: "a".repeat(32), mint: CARLA, source: "page", revision: 1 },
  });
  await act(async () => root.render(<SplitPage split={split.address} />));
  expect(button("Pay with another token ›")).toBeUndefined();
  expect(button("Take Not PSA for $5.78")).toBeDefined();
});

it.each(["revised", "disabled", "removed from the list"])(
  "joins the original invitation after its page is %s",
  async (change) => {
    const context = {
      network: "devnet",
      page: "a".repeat(32),
      mint: CARLA,
      source: "page",
      revision: 1,
    } as const;
    split = gradeSplit({ context });
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return Response.json(
        change === "removed from the list"
          ? null
          : { revision: change === "revised" ? 2 : 1, draft: { actions: { split: false } } },
      );
    });
    await act(async () => root.render(<SplitPage split={split.address} />));
    expect(node.textContent).toContain("What grade?");
    expect(node.textContent).toContain("22m left");
    await act(async () => button("Take Not PSA for $5.78")?.click());
    expect(join).toHaveBeenCalledWith(expect.objectContaining({ address: CARLA }), split, 3, {
      client: root.client,
    });
    expect(asked.some((url) => url.includes("/pages") || url.includes("/split/open"))).toBe(false);
  },
);

describe("a Split two tokens play in", () => {
  const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
  const context = { network: "devnet", mint: BONK, page: "", revision: 0, source: "button" } as const;
  const show = (from?: string) =>
    act(async () => root.render(<SplitPage split={split.address} {...(from && { from })} />));
  const back = () =>
    [...node.querySelectorAll("a")].find((a) => a.textContent === "Back to Packs")?.getAttribute("href");

  it("takes the Seat for the token the Player came with, and leads back to its Packs", async () => {
    split = gradeSplit({ context });
    await show(WIF);
    expect(back()).toBe(`/tokens/${WIF}?pack=pokemon_25`);
    await act(async () => button("Take Not PSA for $5.78")?.click());
    expect(join).toHaveBeenCalledWith(expect.objectContaining({ address: CARLA }), split, 3, {
      client: root.client,
      token: WIF,
    });
  });

  it("leads each Player back to their own Seat's token, whatever the link says", async () => {
    const seats = split.answers.map((a, i) => (i === 3 ? { ...a, holder: CARLA, token: WIF } : a));
    split = gradeSplit({ context, answers: seats });
    await show(BONK);
    expect(back()).toBe(`/tokens/${WIF}?pack=pokemon_25`);
    expect(node.querySelectorAll('.split-seat [role="img"]')).toHaveLength(3);
  });

  it("shows a result whose token cannot be read, after three seconds", async () => {
    vi.useFakeTimers();
    try {
      ripped.mockClear();
      packs = [{ code: "pokemon_25", price: 25, category: { label: "Pokémon" } }];
      vi.stubGlobal("fetch", () => new Promise(() => undefined));
      split = gradeSplit({
        context,
        state: "Closed",
        answers: split.answers.map((a, i) => (i === 1 ? { ...a, holder: CARLA } : a)),
        outcome: { answer: 1, card: "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V" },
      });
      await show();
      expect(ripped).not.toHaveBeenCalled();
      const reveal = node.querySelector(".split-reveal");
      expect(reveal?.className).toContain("sealed");
      await act(async () => vi.advanceTimersByTime(3_000));
      expect(ripped).toHaveBeenCalledWith(expect.objectContaining({ seal: {} }));
      expect(reveal?.className).not.toContain("sealed");
    } finally {
      packs = [];
      vi.useRealTimers();
    }
  });

  it("shares the Split without the token the Player came with", async () => {
    split = gradeSplit({ context });
    const share = vi.fn(async (_: ShareData) => undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    await show(WIF);
    await act(async () => button("Share invite")?.click());
    expect(share.mock.calls[0]?.[0].url).toMatch(new RegExp(`/splits/${split.address}$`));
  });
});

describe("a Player alone in the Split they opened", () => {
  const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const opened = (mint: string) =>
    ({ network: "devnet", mint, page: "", revision: 0, source: "button" }) as const;
  const seats = (holders: (string | undefined)[]) =>
    gradeSplit().answers.map((a, i) => ({ ...a, holder: holders[i] }));
  const other = gradeSplit({ address: "Other", context: opened(BONK), answers: seats([BONK]) });
  const show = () => act(async () => root.render(<SplitPage split={split.address} />));
  beforeEach(() => {
    move.mockClear();
    replace.mockClear();
    split = gradeSplit({ context: opened(CARLA), answers: seats([undefined, CARLA]) });
    filling = [other];
  });
  afterEach(() => {
    filling = [];
  });

  it("is taken to another that waits for their Answer, and keeps their own token", async () => {
    await show();
    expect(node.textContent).toContain("Another Player is waiting.");
    await act(async () => button("Join them")?.click());
    expect(move).toHaveBeenCalledWith(
      expect.objectContaining({ address: CARLA }),
      split,
      { split: other, answer: 1 },
      expect.objectContaining({ token: CARLA }),
    );
    expect(replace).toHaveBeenCalledWith(`/splits/Other?token=${CARLA}`);
  });

  it("stays, and is told why, when the move is refused", async () => {
    move.mockRejectedValueOnce(new Error("One of the two splits changed. Nothing was moved."));
    await show();
    await act(async () => button("Join them")?.click());
    expect(replace).not.toHaveBeenCalled();
    expect(document.body.textContent + node.textContent).toContain("Nothing was moved.");
    expect(button("Join them")?.disabled).toBe(false);
  });

  it("is taken there once their seat shows, when the move could not be confirmed", async () => {
    vi.useFakeTimers();
    try {
      target = other;
      move.mockRejectedValueOnce(new MoveUnsure("We could not confirm the move yet."));
      await show();
      await act(async () => button("Join them")?.click());
      await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
      expect(replace).not.toHaveBeenCalled();
      split = gradeSplit({ context: opened(CARLA), state: "Cancelled", answers: seats([undefined, CARLA]) });
      target = { ...other, answers: seats([BONK, CARLA]) };
      await act(async () => void (await vi.advanceTimersByTimeAsync(9_000)));
      expect(replace).toHaveBeenCalledWith(`/splits/Other?token=${CARLA}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is told once why, on the page of the seat an earlier press paid for", async () => {
    arriveAt(new EarlierSeat(split.address));
    const words = "Your earlier payment for a seat went through.";
    const page = () =>
      act(async () =>
        root.render(
          <ToastProvider>
            <SplitPage split={split.address} />
          </ToastProvider>,
        ),
      );
    await page();
    expect(document.body.textContent).toContain(words);
    await act(async () => root.render(null));
    await page();
    expect(arrivedAt(split.address)).toBe(false);
  });

  it("is taken to the seat an earlier press paid for", async () => {
    move.mockRejectedValueOnce(new EarlierSeat("Paid"));
    await show();
    await act(async () => button("Join them")?.click());
    expect(replace).toHaveBeenCalledWith(`/splits/Paid?token=${CARLA}`);
  });

  it("is offered nothing once somebody joined, or while nobody waits", async () => {
    split = gradeSplit({ context: opened(CARLA), answers: seats([BONK, CARLA]) });
    await show();
    expect(button("Join them")).toBeUndefined();
    filling = [];
    split = gradeSplit({ context: opened(CARLA), answers: seats([undefined, CARLA]) });
    await show();
    expect(button("Join them")).toBeUndefined();
  });
});
