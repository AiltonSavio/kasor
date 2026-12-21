// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Editor } from "@/app/token-pack/preview/Editor";
import { ToastProvider } from "@/components/Toasts";
import { MintStore } from "@/components/tokens/MintStore";
import * as attempts from "@/lib/checkoutRun/ripAttempt";
import { purchasesRead } from "@/lib/data/purchases";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { usdcRead } from "@/lib/data/wallet";
import type { PurchaseView } from "@/lib/purchaseView";
import { type Draft, layouts, pageLayout, studioDraft } from "@/lib/tokenPack/community";
import { validateDraft } from "@/server/tokenPack/design";
import home from "./fixtures/home/packs.json";
import { createRoot } from "./helpers/dataRoot";

/** The screen with the toasts it says things in: one tree, so a re-render keeps its state. */
const ToastedStore = () => (
  <ToastProvider>
    <MintStore mint={mint} />
  </ToastProvider>
);

const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const packs = [home.packs[0], home.packs[10]] as import("@/lib/packs").Pack[];
const draft: Draft = {
  mint,
  color: "#ffaa33",
  ground: "#121212",
  title: "",
  social: "",
  intro: "",
  logo: "",
  background: "",
  wrapper: "",
  finish: "Classic",
  prefer: "",
  packs: packs.map((p) => p.code),
};
const page = { id: "test", revision: 1, live: false, draft };
const rip = vi.fn();
const publish = vi.hoisted(() => vi.fn());
const wallet = { address: mint, name: "Buyer", isCurrent: () => true, signTransaction: vi.fn() };
let connected = false;
vi.mock("@/lib/chain", async (original) => ({
  ...(await original<object>()),
  usdcBalance: () => new Promise(() => {}),
}));
let params = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(location.search),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/WalletContext", () => ({
  useWallet: () => ({ wallet: connected ? wallet : undefined, openConnect: rip }),
}));
vi.mock("@/components/rip3d/Rip3D", () => ({ Rip3D: () => null }));
vi.mock("@/lib/data/community", async (original) => ({
  ...(await original<object>()),
  usePublicPage: () => ({ data: page }),
  creatorRequest: publish,
  countVisit: async () => {},
}));
vi.mock("@/lib/data/packs", () => ({ usePackList: () => ({ packs: home.packs }) }));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({ begin: vi.fn() }) }));
vi.mock("@/components/PackCarousel", () => ({
  PackCarousel: ({ packs }: { packs: DraftPack[] }) =>
    packs.map((p) => <div data-choice={p.code} key={p.code} />),
}));
type DraftPack = (typeof packs)[number];
vi.mock("@/components/PackTabs", () => ({
  PackTabs: ({ pack }: { pack: DraftPack }) => <div data-detail={pack.code} />,
}));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const host = document.createElement("div");
document.body.append(host);
let root: ReturnType<typeof createRoot>;
afterEach(() => {
  if (root) act(() => root.unmount());
  connected = false;
  recorded = [];
  publish.mockClear();
  rip.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("round trips the original draft and an ordered edit", async () => {
  expect(await validateDraft(draft)).toEqual(draft);
  const edit = {
    ...draft,
    arranged: true as const,
    layout: "Gallery" as const,
    packs: [...draft.packs].reverse(),
  };
  expect(await validateDraft(studioDraft(edit, draft))).toEqual(edit);
  expect(pageLayout("Other")).toBe("Default");
});
it.each(layouts)("orders %s, shares facts, checkout and detail links", async (layout) => {
  root = createRoot(host);
  root.client.setQueryData(mintIdentityRead(mint).queryKey, {
    network: "mainnet",
    mint,
    name: "Bonk",
    symbol: "BONK",
    decimals: 5,
  });
  page.draft = { ...draft, arranged: true, layout, packs: [packs[1].code, "gone", packs[0].code] };
  params = new URLSearchParams();
  const render = () =>
    act(async () => {
      window.history.replaceState(null, "", `/tokens/${mint}?${params}`);
      root.render(<ToastedStore />);
    });
  await render();
  expect(Array.from(host.querySelectorAll("[data-choice]"), (el) => el.getAttribute("data-choice"))).toEqual([
    packs[1].code,
    packs[0].code,
  ]);
  expect(host.querySelector(".pack-facts")?.textContent).toContain("Top pull");
  expect(host.querySelector(".pack-facts")?.textContent).toContain("Sell any Card back instantly");
  if (layout === "Compare") expect(host.querySelector(".odds-value,.odds-share")).toBeNull();
  else {
    expect(host.querySelector(".odds-value")?.textContent).toBe("$25 to $50");
    expect(host.querySelector(".odds-share")?.textContent).toBe("75% of Packs");
  }
  expect(host.querySelector(".pack-facts")?.textContent).toContain("$5,000");
  expect(host.querySelector(".rip")?.textContent).toContain("$50");
  await act(async () => host.querySelector<HTMLButtonElement>(".rip")?.click());
  expect(rip).toHaveBeenCalledTimes(1);
  if (layout === "Gallery") {
    await act(async () => host.querySelectorAll<HTMLButtonElement>("[data-choice] .rip")[1].click());
    expect(rip).toHaveBeenCalledTimes(2);
    expect(new URLSearchParams(location.search).get("pack")).toBe(packs[0].code);
  }
  params = new URLSearchParams({ pack: packs[0].code, entrance: "telegram" });
  await render();
  expect(host.querySelector(".rip")?.textContent).toContain(layout === "Compare" ? "$50" : "$25");
  const links = Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href*="details=1"]'));
  expect(
    links.some((link) => link.search.includes("entrance=telegram") && link.search.includes(packs[0].code)),
  ).toBe(true);
  params = new URLSearchParams({ pack: "gone", details: "1" });
  await render();
  expect(document.body.textContent).toContain("That Pack is no longer on this page.");
  params = new URLSearchParams({ pack: packs[0].code, details: "1", entrance: "telegram" });
  await render();
  expect(host.querySelector("[data-detail]")?.getAttribute("data-detail")).toBe(packs[0].code);
});
it("moves across categories by keyboard and updates the preview when switched off", async () => {
  const frame = document.implementation.createHTMLDocument();
  vi.spyOn(HTMLIFrameElement.prototype, "contentDocument", "get").mockReturnValue(frame);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <Editor mint={mint} approved fixture tab="Packs" packs={packs} initial={{ ...page, draft }} />,
    ),
  );
  await act(async () =>
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent === "Gallery")
      ?.click(),
  );
  const handle = host.querySelector<HTMLButtonElement>(".studio-grip");
  expect(handle).toBeTruthy();
  await act(async () => {
    handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  expect(host.querySelector(".studio-position")?.textContent).toContain("2 of 2");
  const order = () =>
    Array.from(
      host.querySelector("iframe")?.contentDocument?.querySelectorAll(".gallery-grid [data-choice]") ?? [],
      (el) => el.getAttribute("data-choice"),
    );
  expect(order()).toEqual([packs[1].code, packs[0].code]);
  await act(async () => host.querySelector<HTMLInputElement>(".studio-packs input")?.click());
  expect(order()).toEqual([packs[0].code]);
  await act(async () =>
    host.querySelectorAll<HTMLButtonElement>(".studio-switch fieldset button")[1].click(),
  );
  expect(host.querySelector("iframe")?.width).toBe("1440");
  expect(order()).toEqual([packs[0].code]);
});

it("drops a Pack on a row in another franchise by touch", async () => {
  root = createRoot(host);
  await act(async () =>
    root.render(
      <Editor mint={mint} approved fixture tab="Packs" packs={packs} initial={{ ...page, draft }} />,
    ),
  );
  const handles = host.querySelectorAll<HTMLButtonElement>(".studio-grip");
  const grip = handles[0];
  grip.setPointerCapture = vi.fn();
  grip.hasPointerCapture = () => true;
  handles.forEach((el, i) => {
    el.getBoundingClientRect = () => new DOMRect(0, 50 + i * 50, 44, 44);
  });
  const touch = (type: string, y: number) =>
    act(async () => {
      grip.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: "touch", pointerId: 2, clientY: y }),
      );
    });
  vi.useFakeTimers();
  try {
    await touch("pointerdown", 70);
    // The finger holds the dots before it drags, so the page scrolls under a swipe instead.
    await act(async () => vi.advanceTimersByTime(400));
    await touch("pointermove", 120);
    await touch("pointerup", 120);
  } finally {
    vi.useRealTimers();
  }
  expect(grip.setPointerCapture).toHaveBeenCalledWith(2);
  expect(host.querySelector(".studio-packs input")?.getAttribute("data-code")).toBe(packs[1].code);
  expect(host.querySelector(".studio-position")?.textContent).toContain("2 of 2");
});

/** What the connected wallet's purchase record lists. */
let recorded: PurchaseView[] = [];
async function openOffers(layout: Draft["layout"], codes = ["pokemon_25", "pokemon_250"], arranged?: true) {
  root = createRoot(host);
  root.client.setQueryData(mintIdentityRead(mint).queryKey, {
    network: "mainnet",
    mint,
    name: "Bonk",
    symbol: "BONK",
    decimals: 5,
  });
  // Her purchase record has answered, and answers the same on a refetch.
  const record = { network: "devnet", wallet: wallet.address, seq: 1, purchases: recorded };
  vi.stubGlobal("fetch", async (url: string) =>
    String(url).startsWith("/api/purchases?")
      ? Response.json(record)
      : Promise.reject(new Error(`unexpected ${url}`)),
  );
  root.client.setQueryData(purchasesRead(wallet.address).queryKey, record);
  page.draft = { ...draft, layout, packs: codes, arranged };
  window.history.replaceState(null, "", `/tokens/${mint}`);
  const render = () => act(async () => root.render(<ToastedStore />));
  await render();
  return async (selector: string) => {
    const target = host.querySelector<HTMLElement>(selector);
    if (!target) throw new Error(selector);
    await act(async () => target.click());
    // Next provides new search params on a history change.
    await render();
  };
}

function odds() {
  return [
    host.querySelector(".selected-odds h3")?.textContent,
    host.querySelector(".odds-value")?.textContent,
  ];
}

it.each(["Gallery", "Compare"] as const)(
  "%s offers Ana no Rip on the row of a Pack she paid for that never opened, and still offers the other row",
  async (layout) => {
    connected = true;
    const paidAt = Date.now() - 3 * 3_600_000;
    recorded = [
      {
        id: "p1",
        revision: 4,
        network: "devnet",
        wallet: wallet.address,
        packType: "pokemon_250",
        createdAt: paidAt,
        updatedAt: paidAt,
        payment: "paid",
        signature: `${"5".repeat(87)}1`,
        chain: { seen: "finalized", error: false },
        locksWallet: false,
        overdue: true,
        stuck: { kind: "not-opened", tryUntil: paidAt + 7_200_000, refundBy: paidAt + 11_400_000 },
      },
    ];
    await openOffers(layout);
    await act(async () => root.client.setQueryData(usdcRead(wallet.address).queryKey, 930_500_000n));

    const rip = (code: string) => host.querySelector<HTMLButtonElement>(`[data-choice="${code}"] button.rip`);
    expect(rip("pokemon_250")?.disabled).toBe(true);
    expect(rip("pokemon_25")?.disabled).toBe(false);
    expect(host.querySelector(".shelf-recovery")?.textContent).toContain("could not be opened in time");
  },
);

it("Gallery identifies the selected Pack and uses its odds at wallet connect", async () => {
  const select = await openOffers("Gallery");
  expect(odds()).toEqual(["Odds and value · Pokémon $25", "$13 to $30"]);

  await select('[data-choice="pokemon_250"] .layout-art');
  expect(odds()).toEqual(["Odds and value · Pokémon $250", "$150 to $250"]);
  expect(host.querySelector('[data-choice="pokemon_250"] [aria-pressed=true]')).toBeTruthy();
  expect(host.querySelector('[data-choice="pokemon_25"] [aria-pressed=false]')).toBeTruthy();
  const atConnect = vi.fn();
  rip.mockImplementationOnce(() => atConnect(odds()));
  await act(async () => host.querySelector<HTMLButtonElement>('[data-choice="pokemon_250"] .rip')?.click());
  expect(odds()).toEqual(["Odds and value · Pokémon $250", "$150 to $250"]);
  expect(atConnect).toHaveBeenCalledWith(["Odds and value · Pokémon $250", "$150 to $250"]);
});
it("Compare shows no selected row or table odds, including after a direct Rip", async () => {
  await openOffers("Compare");
  const check = () => {
    expect(
      host.querySelector(".compare-row[data-active],.compare-row [aria-pressed],.selected-odds,.odds-tiles"),
    ).toBeNull();
    expect(host.textContent).not.toContain("Odds and value");
  };
  check();
  const atConnect = vi.fn();
  rip.mockImplementationOnce(() =>
    atConnect(host.querySelector(".community-face")?.closest("[data-choice]")?.getAttribute("data-choice")),
  );
  await act(async () => host.querySelector<HTMLButtonElement>('[data-choice="pokemon_250"] .rip')?.click());
  expect(atConnect).toHaveBeenCalledExactlyOnceWith("pokemon_250");
  check();
});

it("centres both token header copy icons in 44px phone targets", async () => {
  await openOffers("Gallery", ["eipokemon_25"], true);
  const viewport = new Window({ width: 360, height: 844 });
  try {
    const doc = viewport.document;
    doc.head.innerHTML = `<style>${readFileSync("src/app/globals.css", "utf8")}${readFileSync("src/components/tokens/mint-store.css", "utf8")}</style>`;
    doc.body.innerHTML = host.innerHTML;
    const buttons = doc.querySelectorAll(".mint-side button");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const style = viewport.getComputedStyle(button);
      expect(style.width).toBe("44px");
      expect(style.height).toBe("44px");
      expect(style.justifyContent).toBe("center");
      expect(style.alignItems).toBe("center");
    }
  } finally {
    await viewport.happyDOM.close();
  }
});

it("Gallery names select and direct Rip switches the odds before opening the wallet", async () => {
  const select = await openOffers("Gallery");
  await select('[data-choice="pokemon_250"] .gallery-choice > span');
  expect(odds()).toEqual(["Odds and value · Pokémon $250", "$150 to $250"]);
  expect(rip).not.toHaveBeenCalled();
  const atConnect = vi.fn();
  rip.mockImplementationOnce(() => atConnect(odds()));
  await act(async () => host.querySelector<HTMLButtonElement>('[data-choice="pokemon_25"] .rip')?.click());
  expect(atConnect).toHaveBeenCalledExactlyOnceWith(["Odds and value · Pokémon $25", "$13 to $30"]);
  expect(host.querySelectorAll(".odds-tiles")).toHaveLength(1);
});

it.each([undefined, ...layouts])(
  "renders an unmarked %s page in catalogue order even when ticked backwards",
  async (layout) => {
    await openOffers(layout, ["onepiece_50", "gone", "pokemon_25"]);
    expect(
      Array.from(host.querySelectorAll("[data-choice]"), (el) => el.getAttribute("data-choice")),
    ).toEqual(["pokemon_25", "onepiece_50"]);
  },
);

it.each([false, true])(
  "publishes the order visible in Studio without dragging (already arranged %s)",
  async (marked) => {
    connected = true;
    root = createRoot(host);
    const catalogue = [packs[0], packs[1], home.packs[5] as DraftPack];
    const codes = catalogue.map((p) => p.code);
    const previous = {
      ...draft,
      layout: "Default" as const,
      packs: [...codes].reverse(),
      ...(marked ? { arranged: true as const } : {}),
    };
    await act(async () =>
      root.render(
        <Editor mint={mint} approved tab="Packs" packs={catalogue} initial={{ ...page, draft: previous }} />,
      ),
    );
    const expected = marked ? previous.packs : codes;
    expect(
      Array.from(host.querySelectorAll(".studio-packs input"), (el) => el.getAttribute("data-code")),
    ).toEqual(expected);
    await act(async () => host.querySelector<HTMLButtonElement>(".creator-tools button.primary")?.click());
    expect(publish.mock.calls[0][2]).toMatchObject({
      action: "publish",
      draft: { arranged: true, packs: expected },
    });
  },
);

it.each([false, true])(
  "a connected Gallery press starts B at its price exactly once (rapid C %s)",
  async (rapid) => {
    connected = true;
    const payments = attempts.ripPayments();
    vi.spyOn(attempts, "ripPayments").mockReturnValue(payments);
    const start = vi.spyOn(payments, "start");
    await openOffers("Gallery", ["pokemon_25", "onepiece_50", "pokemon_250"], true);
    expect(
      host.querySelector('[data-choice="pokemon_25"] .gallery-choice')?.getAttribute("aria-pressed"),
    ).toBe("true");
    const buttons = host.querySelectorAll<HTMLButtonElement>("[data-choice] .rip");
    expect(Array.from(buttons, (button) => button.closest("article")?.dataset.choice)).toEqual([
      "pokemon_25",
      "onepiece_50",
      "pokemon_250",
    ]);
    await act(async () => {
      buttons[1].click();
      if (rapid) buttons[2].click();
    });
    // The wallet's balance is still being read: B's Rip waits for it, and C's press changes nothing.
    expect(new URLSearchParams(location.search).get("pack")).toBe("onepiece_50");
    expect(host.querySelector('[data-choice="onepiece_50"] .rip')?.textContent).toBe("Rip · $50");
    expect(host.querySelector('[data-choice="onepiece_50"] .rip')?.getAttribute("aria-busy")).toBe("true");
    // Gallery draws the selected Pack's Rip in its sidebar too: every busy Rip is B's.
    for (const busy of host.querySelectorAll('.rip[aria-busy="true"]')) {
      expect(busy.textContent).toBe("Rip · $50");
      expect(busy.closest("[data-choice]")?.getAttribute("data-choice") ?? "onepiece_50").toBe("onepiece_50");
    }
    expect(host.querySelector<HTMLButtonElement>('[data-choice="pokemon_250"] .rip')?.disabled).toBe(true);
    expect(start).toHaveBeenCalledTimes(1);
    expect(payments.current()).toMatchObject({
      wallet: wallet.address,
      pack: { code: "onepiece_50", price: 50 },
      terms: { price: 50000000n },
    });
    expect(rip).not.toHaveBeenCalled();
  },
);
it.each(["Gallery", "Compare"] as const)(
  "%s links each offer and shows its wallet shortfall before selection",
  async (layout) => {
    connected = true;
    await openOffers(layout, ["pokemon_25", "pokemon_250"], true);
    await act(async () => {
      root.client.setQueryData(usdcRead(wallet.address).queryKey, 93050000n);
      await new Promise((r) => setTimeout(r, 10));
    });
    const rows = Array.from(host.querySelectorAll("[data-choice]"));
    expect(rows.map((row) => row.querySelector(".rip")?.textContent)).toEqual([
      "Rip · $25",
      "Need $156.95 more",
    ]);
    expect(rows[1].querySelector("button.rip:disabled")).toBeTruthy();
    for (const row of rows) {
      const link = row.querySelector<HTMLAnchorElement>("a:has(.layout-art)");
      expect(link?.search).toContain("details=1");
      expect(link?.search).toContain(row.getAttribute("data-choice"));
      expect(link?.getAttribute("aria-label")).toContain("inside");
      expect(row.querySelector(".rip")?.getAttribute("aria-label")).toContain("Pokémon");
      expect(link?.querySelector("button")).toBeNull();
      if (layout === "Compare") {
        const code = row.getAttribute("data-choice");
        const pack = home.packs.find((p) => p.code === code);
        const games = row.querySelectorAll('.compare-action a[href*="/games?"]');
        expect(games).toHaveLength(1);
        expect(games[0].getAttribute("href")).toBe(`/tokens/${mint}/games?pack=${code}`);
        expect(games[0].getAttribute("aria-label")).toBe(
          `Play together, multiplayer games for ${pack?.name}`,
        );
        expect(games[0].textContent).toBe("Play together");
      }
    }
    if (layout === "Compare") {
      expect(host.querySelectorAll('a[href*="/games?"]')).toHaveLength(rows.length);
      expect(host.querySelector('.compare-tools a[href*="/games?"]')).toBeNull();
    }
  },
);
it.each(["Gallery", "Compare"] as const)(
  "%s buys only the filtered Pack at its shown terms despite a rapid second press",
  async (layout) => {
    connected = true;
    const payments = attempts.ripPayments();
    vi.spyOn(attempts, "ripPayments").mockReturnValue(payments);
    const start = vi.spyOn(payments, "start");
    const select = await openOffers(layout, ["onepiece_50", "pokemon_25", "pokemon_250"], true);
    await select('[data-chip="pokemon"]');
    expect(host.querySelector('[data-choice="onepiece_50"]')).toBeNull();
    const phone = new Window({ width: 390, height: 844 });
    try {
      const doc = phone.document;
      doc.body.innerHTML = host.innerHTML;
      const style = doc.createElement("style");
      style.textContent = readFileSync("src/components/tokens/mint-store.css", "utf8");
      doc.head.append(style);
      const display = (selector: string) => {
        const element = doc.querySelector(selector);
        if (!element) throw Error(selector);
        return phone.getComputedStyle(element).display;
      };
      if (layout === "Gallery") {
        expect(display("button.gallery-choice")).toBe("none");
        expect(display("a.gallery-choice")).toBe("flex");
        expect(display(".gallery-grid .gallery-action")).toBe("flex");
      } else expect(display(".compare-action")).not.toBe("none");
    } finally {
      await phone.happyDOM.close();
    }
    const buttons = host.querySelectorAll<HTMLButtonElement>("[data-choice] .rip");
    expect(buttons[1]?.textContent).toBe("Rip · $250");
    await act(async () => {
      buttons[1].click();
      host.querySelector<HTMLButtonElement>('[data-choice="pokemon_250"] .rip')?.click();
      buttons[0].click();
    });
    expect(new URLSearchParams(location.search).get("pack")).toBe("pokemon_250");
    expect(host.querySelector('[data-choice="pokemon_250"] .rip')?.textContent).toBe("Rip · $250");
    expect(host.querySelector('[data-choice="pokemon_250"] .rip')?.getAttribute("aria-busy")).toBe("true");
    for (const busy of host.querySelectorAll('.rip[aria-busy="true"]')) {
      expect(busy.textContent).toBe("Rip · $250");
      expect(busy.closest("[data-choice]")?.getAttribute("data-choice") ?? "pokemon_250").toBe("pokemon_250");
    }
    expect(rip).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledTimes(1);
    expect(payments.current()).toMatchObject({
      pack: { code: "pokemon_250", price: 250 },
      terms: { price: 250000000n },
    });
    expect(location.search).not.toContain("details");
  },
);
it("Compare skips duplicate price tiers in page order and never pads a short fan", async () => {
  const select = await openOffers(
    "Compare",
    ["pokemon_25", "eipokemon_25", "onepiece_50", "eipokemon_100", "pokemon_250"],
    true,
  );
  const tiers = () =>
    Array.from(host.querySelectorAll<HTMLElement>(".compare-fan [data-tier]"), (el) => el.dataset.tier);
  expect(tiers()).toEqual(["25", "50", "100"]);
  await select('[data-chip="onepiece"]');
  expect(tiers()).toEqual(["50"]);
});
it("Showcase keeps its selected offer and both inside links together", async () => {
  connected = true;
  const select = await openOffers("Showcase");
  await act(async () => {
    root.client.setQueryData(usdcRead(wallet.address).queryKey, 93050000n);
    await new Promise((r) => setTimeout(r, 10));
  });
  await select('[data-choice="pokemon_250"]');
  expect(host.querySelector(".showcase-focus .rip")?.textContent).toBe("Need $156.95 more");
  expect(host.querySelector(".showcase-focus .balance-hint")?.textContent).toContain("This pack costs");
  expect(host.querySelectorAll('.showcase-focus a[href*="pokemon_250"][href*="details=1"]')).toHaveLength(2);
});

it("Showcase shows a phone the Pack, its name and facts, Rip, then the odds, in reading order", async () => {
  connected = true;
  await openOffers("Showcase", ["pokemon_25", "pokemon_250"], true);
  await act(async () => {
    root.client.setQueryData(usdcRead(wallet.address).queryKey, 1050000n);
    await new Promise((r) => setTimeout(r, 10));
  });
  const section = host.querySelector(".layout-showcase");
  expect(section?.querySelector(".showcase-focus .tk-note")).toBeTruthy();
  const parts = [
    "tk-filters",
    "showcase-list",
    "showcase-focus",
    "pack-stage",
    "pack-facts",
    "rip",
    "tk-note",
    "inside",
  ];
  type Part = {
    classList: { contains(name: string): boolean };
    querySelector(s: string): unknown;
    className: string;
  };
  const part = (el: Part) =>
    parts.find((name) => el.classList.contains(name)) ??
    (el.querySelector(".pack-title") ? "pack-title" : el.className);
  for (const width of [390, 600, 800, 1440]) {
    const viewport = new Window({ width, height: 844 });
    try {
      const doc = viewport.document;
      const style = doc.createElement("style");
      style.textContent =
        readFileSync("src/app/globals.css", "utf8") +
        readFileSync("src/components/tokens/mint-store.css", "utf8");
      doc.head.append(style);
      doc.body.innerHTML = `<main class="mint-store"><div class="tk-stage">${section?.outerHTML}</div></main>`;
      // A phone hides only the balance explanation; any other hint under Rip stays, as this one now does.
      doc.querySelector(".balance-hint")?.classList.remove("balance-hint");
      type Shown = ReturnType<typeof doc.querySelector>;
      const seen = (parent: Shown) => {
        const children = Array.from(parent?.children ?? []).filter(
          (el) => viewport.getComputedStyle(el).display !== "none",
        );
        const order = (el: NonNullable<Shown>) => Number(viewport.getComputedStyle(el).order) || 0;
        const shown = [...children].sort((a, b) => order(a) - order(b));
        expect(shown).toEqual(children);
        return shown.map(part);
      };
      if (width <= 800) {
        expect(seen(doc.querySelector(".layout-showcase"))).toEqual([
          "tk-filters",
          "showcase-list",
          "showcase-focus",
        ]);
      }
      expect(seen(doc.querySelector(".showcase-focus"))).toEqual([
        "pack-stage",
        "pack-title",
        "pack-facts",
        "rip",
        "tk-note",
        "inside",
      ]);
      const rip = doc.querySelector(".showcase-focus .rip");
      const note = doc.querySelector(".showcase-focus .tk-note");
      if (!rip || !note) throw Error("Missing Rip");
      expect(viewport.getComputedStyle(rip).getPropertyValue("margin-inline")).toBe("auto");
      expect(viewport.getComputedStyle(note).textAlign).toBe("center");
    } finally {
      await viewport.happyDOM.close();
    }
  }
});

it("Showcase lines its wrapped chips up as one block and ends the first row with the price button", async () => {
  const codes = [...new Map(home.packs.map((p) => [p.category.chip, p.code])).values()].slice(0, 7);
  await openOffers("Showcase", codes, true);
  const filters = host.querySelector(".tk-filters");
  for (const width of [390, 600, 601, 1440]) {
    const viewport = new Window({ width, height: 844 });
    try {
      const doc = viewport.document;
      const style = doc.createElement("style");
      style.textContent =
        readFileSync("src/app/globals.css", "utf8") +
        readFileSync("src/components/tokens/mint-store.css", "utf8");
      doc.head.append(style);
      doc.body.innerHTML = `<main class="mint-store"><section class="layout-showcase">${filters?.outerHTML}</section></main>`;
      const look = (selector: string) => {
        const element = doc.querySelector(selector);
        if (!element) throw Error(selector);
        return viewport.getComputedStyle(element);
      };
      const wraps = width > 600;
      expect(look(".tk-filters").alignItems).toBe(wraps ? "start" : "center");
      expect(look(".chips-row").flexGrow || "0").toBe(wraps ? "1" : "0");
      expect(look(".chips > .btn").flexGrow || "0").toBe(wraps ? "1" : "0");
      expect(look(".price-filter-open").marginTop || "0px").toBe(wraps ? "6px" : "0px");
      expect(look(".chips").flexWrap).toBe(wraps ? "wrap" : "nowrap");
    } finally {
      await viewport.happyDOM.close();
    }
  }
});

it.each(["Gallery", "Compare", "Showcase"] as const)(
  "%s scrolls one chip row through 600px and wraps above it",
  async (layout) => {
    const codes = [...new Map(home.packs.map((p) => [p.category.chip, p.code])).values()].slice(0, 7);
    await openOffers(layout, codes, true);
    const filters = host.querySelector(".tk-filters");
    expect(filters?.querySelectorAll("[data-chip]")).toHaveLength(8);
    expect(filters?.querySelector(".chips-row + .price-filter-open")).toBeTruthy();
    for (const width of [390, 600, 601, 1440]) {
      const viewport = new Window({ width, height: 844 });
      try {
        const doc = viewport.document;
        const style = doc.createElement("style");
        style.textContent =
          readFileSync("src/app/globals.css", "utf8") +
          readFileSync("src/components/tokens/mint-store.css", "utf8");
        doc.head.append(style);
        doc.body.innerHTML = `<main class="mint-store"><section class="layout-${layout.toLowerCase()}">${filters?.outerHTML}</section></main>`;
        const row = doc.querySelector(".chips-row");
        const chips = doc.querySelector(".chips");
        if (!row || !chips) throw Error("Missing chips");
        row.setAttribute("data-overflow", "true");
        const strip = viewport.getComputedStyle(row);
        const buttons = viewport.getComputedStyle(chips);
        expect(buttons.flexWrap).toBe(width <= 600 ? "nowrap" : "wrap");
        expect(buttons.paddingLeft).toBe("6px");
        expect(buttons.paddingRight).toBe("6px");
        expect(strip.maskImage).toBe("none");
        if (width <= 600) expect(strip.overflowX).toBe("auto");
      } finally {
        await viewport.happyDOM.close();
      }
    }
  },
);
it("Gallery names the sticky offer and requires a new choice after a same-price replacement", async () => {
  const select = await openOffers("Gallery", ["eipokemon_25", "pokemon_25"], true);
  await select('[data-choice="pokemon_25"] button.gallery-choice');
  const offer = () => host.querySelector(".gallery-sidebar .gallery-action");
  expect(offer()?.textContent).toContain("Pokémon Meadow · $25See inside");
  page.draft = { ...page.draft, packs: ["eipokemon_25"] };
  await act(async () => root.render(<ToastedStore />));
  expect(offer()?.textContent).toContain("Choose a Pack");
  expect(offer()?.querySelector(".rip,a")).toBeNull();
  await select('[data-chip="pokemon"]');
  expect(offer()?.querySelector(".rip")).toBeNull();
  await select('[data-choice="eipokemon_25"] button.gallery-choice');
  expect(offer()?.querySelector(".rip")?.textContent).toContain("$25");
});
it("keeps focus on the same Compare Rip button when wallet connection does not open", async () => {
  await openOffers("Compare");
  const button = host.querySelector<HTMLButtonElement>('[data-choice="pokemon_250"] .rip');
  if (!button) throw Error("Missing row");
  button.focus();
  await act(async () => button.click());
  expect(rip).toHaveBeenCalledOnce();
  expect(host.querySelector('[data-choice="pokemon_250"] .rip')).toBe(button);
  expect(document.activeElement).toBe(button);
});

it("Gallery keeps Play together below Rip in the selected column and the desktop sidebar", async () => {
  const select = await openOffers("Gallery", ["pokemon_25", "pokemon_250", "onepiece_50"], true);
  const check = (code: string) => {
    expect(host.querySelectorAll('a[href*="/games?"]')).toHaveLength(2);
    for (const location of [".gallery-sidebar", `[data-choice="${code}"]`]) {
      const link = host.querySelector(`${location} a[href*="/games?"]`);
      expect(link?.getAttribute("href")).toBe(`/tokens/${mint}/games?pack=${code}`);
      const rip = host.querySelector(`${location} .rip`);
      expect(
        rip && link && rip.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  };
  check("pokemon_25");
  await select('[data-choice="pokemon_250"] button.gallery-choice');
  check("pokemon_250");
  await select('[data-choice="onepiece_50"] button.gallery-choice');
  check("onepiece_50");
});
