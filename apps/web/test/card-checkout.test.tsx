// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OwnedScreen } from "@/components/OwnedScreen";
import { useCardCheckout } from "@/components/tokens/CardCheckout";
import { useCardOrigin } from "@/components/tokens/useCardOrigin";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import { lendingOn } from "@/lib/lendingOn";
import { createRoot, type Root } from "./helpers/dataRoot";

const id = "a".repeat(32);
const wallet = "D5NeN4JMo5V626KzVop1qZ66HQnCEGVCdt7rCvJ6AKzD";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const card = {
  address: "BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR",
  name: "Glimmer Otter",
  imageUrl: null,
};
const pack = { code: "pokemon_25", price: "25000000", signature: "4".repeat(88) };
const SALE = "5".repeat(88);
const revealed: PublicSessionView = {
  id,
  wallet,
  card,
  pack,
  kind: "public",
  source: "page",
  destination: BONK,
  packs: [pack.code],
  state: "revealed",
};
const sold = (extra: Partial<PublicSessionView> = {}): PublicSessionView => ({
  ...revealed,
  state: "sold",
  sale: { signature: SALE, amount: "31000000" },
  ...extra,
});

let session: PublicSessionView;
let swapsLive: boolean;
let posted: { path: string; body: Record<string, unknown> }[];
let swapAnswer: () => Response;
const push = vi.fn();
const onSold = vi.fn();
const borrowed = vi.fn();
let page: unknown;
let origins: { card: string; session: string; token: string | null; page: string | null }[];
let keepAnswer: () => Response;
const sign = vi.fn(async (bytes: Uint8Array) => bytes);
const ana = { name: "Ana", address: wallet, signTransaction: sign, isCurrent: () => true };

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: ana, openConnect: vi.fn() }) }));
vi.mock("@/lib/cardInfo", () => ({ fetchCardInfo: async () => ({ ...card, owner: wallet }) }));
vi.mock("@/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("@/lib/tokenSwap")>()),
  swapsOn: () => true,
}));
vi.mock("@/lib/flow", async (original) => ({
  ...(await original<typeof import("@/lib/flow")>()),
  // The sale is signed, then its signature is handed to the checkout before it is sent.
  sellCard: async (_w: unknown, _card: string, _price: bigint, onSigned: (s: string) => Promise<void>) => {
    await onSigned(SALE);
    return { signature: SALE, refund: 31_000_000n };
  },
}));

const reveal = {
  card: {
    address: card.address,
    name: card.name,
    imageUrl: undefined,
    insuredValue: undefined,
    rarity: undefined,
  },
  buyback: 31_000_000n,
  buybackEndsAt: undefined,
  packType: pack.code,
};

function Screen({ session: sessionId }: { session?: string }) {
  const checkout = useCardCheckout(card.address, sessionId, onSold);
  const origin = useCardOrigin(card.address, sessionId, reveal.buyback);
  return (
    <>
      <OwnedScreen
        reveal={reveal}
        canAct
        onSell={() => {}}
        lending={lendingOn({ loan: false, from: origin.from })}
        origin={origin}
        onBorrow={() => void checkout.bar?.keepFirst().then((go) => go && borrowed())}
        checkout={checkout.bar}
      />
      {checkout.sheet}
    </>
  );
}

const quoteBody = {
  transaction: btoa("tx"),
  quote: {
    inAmount: "31000000",
    outAmount: "163400000000",
    minOut: "161700000000",
    validUntil: "0",
    impact: 0.004,
    feeLamports: 5000,
    validForSecs: 60,
  },
};

let host: HTMLElement;
let root: Root | undefined;
const settle = async (ms = 30) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
const mount = async (sessionId: string | null = id) => {
  await act(async () => {
    root?.unmount();
    root = createRoot(host);
    root.render(<Screen session={sessionId ?? undefined} />);
  });
  await settle();
};
/** A button by its words, or by a sale row's label ("Sell for $31" beside its "USDC"). */
const button = (text: string) =>
  [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === text || b.querySelector(".sale-row-label")?.textContent === text,
  );
const text = () => document.body.textContent ?? "";
const click = async (label: string) => {
  const b = button(label);
  if (!b) throw new Error(`No button ${label}: ${text()}`);
  await act(async () => b.click());
  await settle();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  checkoutSecrets.keep(id, "secret");
  session = revealed;
  swapsLive = true;
  posted = [];
  push.mockClear();
  onSold.mockClear();
  borrowed.mockClear();
  page = null;
  origins = [];
  keepAnswer = () => {
    session = { ...revealed, state: "kept" };
    return Response.json({ session });
  };
  sign.mockClear();
  swapAnswer = () => Response.json({ session: sold({ swapPending: "7".repeat(88) }) }, { status: 202 });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (init?.method === "POST" && path.startsWith("/api/checkout/")) posted.push({ path, body });
    if (path === `/api/tokens/${BONK}/packs`)
      return Response.json({
        token: { mint: BONK, symbol: "BONK", name: "Bonk", decimals: 5 },
        packs: [],
        swapsLive,
        checkedAt: Date.now(),
      });
    if (path === `/api/checkout/sessions/${id}`) return Response.json({ session });
    if (path.startsWith("/api/checkout/cards/")) {
      const asked = decodeURIComponent(path.slice("/api/checkout/cards/".length));
      return Response.json({ origin: origins.find((o) => o.card === asked) ?? null });
    }
    if (path === `/api/checkout/sessions/${id}/deposit-token?amount=31000000`)
      return Response.json({
        quote: { mint: BONK, symbol: "BONK", decimals: 5, amount: "163400000000", value: "$31.00" },
      });
    if (path.endsWith("/bulk"))
      return Response.json({ results: [{ nftAddress: card.address, available: true, amount: "31000000" }] });
    if (path.endsWith("/sold")) {
      session = sold();
      return Response.json({ session: { ...revealed, salePending: SALE } }, { status: 202 });
    }
    if (path.endsWith("/keep")) return keepAnswer();
    if (path.startsWith("/api/checkout/pages?"))
      return page ? Response.json(page) : new Response(null, { status: 404 });
    if (path.endsWith("/keep-usdc")) {
      session = sold({ usdcKept: true });
      return Response.json({ session });
    }
    if (path.endsWith("/swap-quote")) return Response.json({ session, ...quoteBody });
    if (path.endsWith("/swap")) return swapAnswer();
    return new Response(null, { status: 404 });
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("puts Sell for the token first and gold, Sell for USDC under it, then Keep, with no word that selling is final", async () => {
  await mount();
  const [token, usdc, keep] = ["Sell for BONK", "Sell for $31", "Keep"].map(button);
  expect([token, usdc, keep].every((b) => b && !b.disabled)).toBe(true);
  expect(token?.className).toContain("primary");
  expect(usdc?.className).not.toContain("primary");
  expect(keep?.className).not.toContain("primary");
  const order = [...document.querySelectorAll("button")].map((b) => b.textContent ?? "");
  expect(order.findIndex((t) => t.startsWith("Sell for BONK"))).toBeLessThan(
    order.findIndex((t) => t.startsWith("Sell for $31")),
  );
  expect(token?.textContent).toContain("about 1,634,000 BONK");
  expect(usdc?.textContent).toContain("USDC");
  expect(text()).toContain("A swap needs separate approval. If it fails, you keep the USDC.");
  expect(text()).not.toContain("Selling is final");
});

it("leaves out the swap when the checkout pays out in USDC or swaps are off", async () => {
  session = { ...revealed, destination: null };
  await mount();
  expect(button("Sell for $31")).toBeDefined();
  expect(button("Sell for BONK")).toBeUndefined();
  expect(text()).not.toContain("Selling is final");
  expect(text()).not.toContain("You keep the USDC.");
  expect(button("Sell for $31")?.className).toContain("primary");
  session = revealed;
  swapsLive = false;
  await mount();
  expect(button("Sell for BONK")).toBeUndefined();
  expect(text()).toContain("Swaps are unavailable here. You keep the USDC.");
  expect(button("Sell for $31")?.className).not.toContain("primary");
});

it("shows the Card's own screen without a checkout in the address", async () => {
  await mount(null);
  expect(button("Keep")).toBeUndefined();
  expect(button("Sell for $31")).toBeDefined();
  expect(posted).toEqual([]);
});

it("sells through the checkout and keeps the USDC she chose, with no swap sheet", async () => {
  await mount();
  await click("Sell for $31");
  await settle(60);
  const paths = posted.map((p) => p.path.split("/").pop());
  expect(paths).toEqual(["sold", "keep-usdc"]);
  expect(posted[0]?.body).toEqual({ signature: SALE, secret: "secret" });
  expect(onSold).toHaveBeenCalledTimes(1);
  expect(document.querySelector("dialog[open]")).toBeNull();
});

it("sells, then quotes the whole sale into the token in a sheet with Keep USDC", async () => {
  await mount();
  await click("Sell for BONK");
  await settle(60);
  expect(posted.map((p) => p.path.split("/").pop())).toEqual(["sold", "swap-quote"]);
  const sheet = document.querySelector("dialog[open]");
  expect(sheet?.getAttribute("aria-label")).toBe("Swap into BONK");
  const words = sheet?.textContent ?? "";
  for (const shown of [
    "You swap31.00 USDC",
    "You get about1,634,000 BONK",
    "At least1,617,000 BONK",
    "Price impact0.4%",
    "Quote validabout 60 s",
  ])
    expect(words).toContain(shown);
  expect(button("Swap into BONK")).toBeDefined();
  expect(button("Keep USDC")).toBeDefined();
});

it("leaves the USDC and offers a fresh quote alone after a refused swap", async () => {
  session = sold();
  await mount();
  await click("Get a quote into BONK");
  swapAnswer = () => Response.json({ code: "SWAP_REFUSED", error: "The route moved." }, { status: 409 });
  await click("Swap into BONK");
  expect(text()).toContain("The route moved.");
  expect(button("Get a quote into BONK")).toBeDefined();
  expect(button("Keep USDC")).toBeDefined();
  expect(posted.map((p) => p.path.split("/").pop())).toEqual(["swap-quote", "swap"]);
});

it("leaves the USDC and offers a fresh quote alone once a quote expires", async () => {
  session = sold();
  await mount();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await click("Get a quote into BONK");
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
    expect(text()).toContain("Quote expired. Get a fresh quote before approving.");
    expect(button("Get a quote into BONK")).toBeDefined();
    expect(posted.map((p) => p.path.split("/").pop())).toEqual(["swap-quote"]);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the Card through the checkout, then shows Your Cards", async () => {
  await mount();
  await click("Keep");
  expect(posted.map((p) => p.path.split("/").pop())).toEqual(["keep"]);
  expect(push).toHaveBeenCalledWith("/cards");
});

it("shows the choices waiting while the paid Pack is still opening", async () => {
  session = { ...revealed, state: "paid", card: undefined };
  await mount();
  expect(button("Keep")?.disabled).toBe(true);
  expect(button("Sell for $31")?.disabled).toBe(true);
  expect(text()).toContain("Reading your Pack's checkout…");
});

const borrowOn = {
  id: "p",
  revision: 1,
  draft: { mint: BONK, actions: { split: false, borrow: true, ripAgain: false } },
};
const borrowButton = () =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Borrow"));

it("records the Card as kept before a Borrow, so the checkout no longer waits on a choice", async () => {
  page = borrowOn;
  await mount();
  await act(async () => borrowButton()?.click());
  await settle();
  expect(posted.map((p) => p.path.split("/").pop())).toEqual(["keep"]);
  expect(borrowed).toHaveBeenCalledTimes(1);
  expect(push).not.toHaveBeenCalled();
});

it("opens no Borrow when the checkout could not record the Card as kept", async () => {
  keepAnswer = () => Response.json({ code: "WRONG_SECRET", error: "Old secret" }, { status: 401 });
  page = borrowOn;
  await mount();
  await act(async () => borrowButton()?.click());
  await settle();
  expect(borrowed).not.toHaveBeenCalled();
  expect(text()).toContain("resumed elsewhere");
});

it("keeps the USDC when she closes the swap's offer", async () => {
  session = sold();
  await mount();
  const close = document.querySelector<HTMLButtonElement>("dialog[open] .dialog-x");
  await act(async () => close?.click());
  await settle();
  expect(posted.map((p) => p.path.split("/").pop())).toEqual(["keep-usdc"]);
  expect(document.querySelector("dialog[open]")).toBeNull();
});

it.each([
  ["a creator's page that does not offer borrowing", "page", false, false],
  ["a creator's page that offers borrowing", "page", true, true],
  ["the token's own Packs, with no creator", "direct", false, false],
] as const)("Borrow on a Card bought from %s", async (_, source, offered, shown) => {
  session = { ...revealed, source };
  page = {
    id: "p",
    revision: 1,
    draft: { mint: BONK, actions: { split: false, borrow: offered, ripAgain: false } },
  };
  await mount();
  expect(borrowButton() !== undefined).toBe(shown);
  expect(text().includes("Borrow up to")).toBe(shown);
  expect(text()).not.toMatch(/does not offer borrowing|Borrowing is not available|borrowed against/);
});

it("shows what the Card is worth in USDC and in the token it came from", async () => {
  await mount();
  expect(button("Sell for $31")?.textContent).toContain("USDC");
  expect(button("Sell for BONK")?.textContent).toContain("about 1,634,000 BONK");
});

it("remembers the token page when the Card is opened later without its checkout in the address", async () => {
  origins = [{ card: card.address, session: id, token: BONK, page: "p" }];
  session = { ...revealed, state: "kept" };
  page = borrowOn;
  await mount(null);
  expect(text()).toContain("Worth about 1,634,000 BONK");
  expect(document.querySelector<HTMLAnchorElement>(`a[href="/tokens/${BONK}"]`)?.textContent).toContain(
    "BONK",
  );
  expect(borrowButton()).toBeDefined();
});

it("treats a Card no checkout names as one from Kasor's own Packs, with no Borrow", async () => {
  origins = [];
  await mount(null);
  expect(borrowButton()).toBeUndefined();
  expect(text()).not.toContain("Packs for");
});

it("ignores a checkout in the address that delivered another Card, and reads the Card's own origin instead", async () => {
  session = { ...revealed, card: { ...card, address: "Another1111111111111111111111111111111111111" } };
  origins = [{ card: card.address, session: id, token: BONK, page: "p" }];
  page = borrowOn;
  await mount();
  expect(document.querySelector<HTMLAnchorElement>(`a[href="/tokens/${BONK}"]`)).not.toBeNull();
  expect(borrowButton()).toBeDefined();
});
