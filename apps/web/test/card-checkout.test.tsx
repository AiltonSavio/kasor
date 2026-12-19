// @vitest-environment happy-dom
import { getBase58Encoder } from "@solana/kit";
import { act, StrictMode } from "react";
import { createRoot as reactRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OwnedScreen } from "@/components/OwnedScreen";
import { SoldCard } from "@/components/SoldCard";
import { useCardSale } from "@/components/tokens/CardCheckout";
import { checkoutSecrets, checkoutSellFor } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import * as checkoutAdapter from "@/lib/checkoutRun/ports";
import { cardInfoRead } from "@/lib/data/cards";
import { tokenCheckoutRead } from "@/lib/data/checkout";
import { newDataClient } from "@/lib/data/client";
import { soldRecord } from "@/lib/history";
import { lendingOn } from "@/lib/lendingOn";
import { checkoutPorts } from "./helpers/checkout-ports";
import { createRoot, type Root, withData } from "./helpers/dataRoot";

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
/** A checkout that delivered another Card, named in an address that opens this one. */
const otherId = "b".repeat(32);
const OTHER_CARD = "Another1111111111111111111111111111111111111";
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
/** Whether the token is still one Kasor sells a Pack for: the server's test before it quotes a swap. */
/** What Jupiter quotes for the sale's 31 USDC, in BONK base units; null when no route takes it. */
let routeOut: string | null;
/** The swap routes asked, by the USDC amount. */
let routesAsked: string[];
let noPacks: boolean;
/** Whether Kasor can build this sale and its swap as one transaction; when not it answers SALE_SWAP_UNFIT. */
let oneApproval: boolean;
let creatorCan: string | undefined;
/** Sales are swapped on this network: mainnet. Devnet simulates the delivery. */
const net = vi.hoisted(() => ({ swapsHere: true }));
const saleBytes = Uint8Array.of(1, ...getBase58Encoder().encode(SALE), 0, 1, 2);
let holdSale: boolean;
/** Who the chain says holds the Card, and whether that read fails. */
const chain = vi.hoisted(() => ({ owner: undefined as string | undefined, down: false }));
/** What the sale is worth in BONK at CoinGecko's price; "0" when it has no price. */
let worthAmount: string;
let posted: { path: string; body: Record<string, unknown> }[];
const push = vi.fn();
const onSold = vi.fn();
const borrowed = vi.fn();
let page: unknown;
let origins: { card: string; session: string; token: string | null; page: string | null }[];
let keepAnswer: () => Response;
/** Bonk's price as `/api/tokens/<mint>/ticker` answers it; a 503 while the price cannot be read. */
let tickerAnswer: () => Response;
const sign = vi.fn(async (bytes: Uint8Array) => bytes);
let connected: boolean;
const ana = { name: "Ana", address: wallet, signTransaction: sign, isCurrent: () => connected };

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet: ana, openConnect: vi.fn() }) }));
vi.mock("@/lib/cardInfo", () => ({
  fetchCardInfo: async () => {
    if (chain.down) throw new TypeError("Failed to fetch");
    return { ...card, owner: chain.owner };
  },
}));
vi.mock("@/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("@/lib/tokenSwap")>()),
  swapsOn: () => net.swapsHere,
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
  const { checkout, origin } = useCardSale({
    card: card.address,
    inAddress: sessionId,
    buyback: reveal.buyback,
    onSold,
  });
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
      {checkout.sold ? (
        <SoldCard card={card.address} name={card.name} sale={checkout.sold} swap={checkout.swap} />
      ) : null}
    </>
  );
}

const quoteBody = {
  approvalId: "approval",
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
/**
 * A button by its words, or by a sale row's label. "Sell for BONK" is the gold row, whatever amount it names;
 * "Sell for $31" is the USDC sale, a row of its own or the line under the gold row.
 */
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => {
    const label = b.querySelector(".btn-label")?.textContent ?? b.textContent?.trim() ?? "";
    if (text === "Sell for BONK") return /^Sell for (.+ BONK|the token)$/.test(label);
    if (text === "Sell for $31") return label === text || label === "or sell for $31 USDC";
    return b.textContent?.trim() === text || label === text;
  });
/** What is on screen, without a toast already on its way out. */
const text = () => {
  const page = document.body.cloneNode(true) as HTMLElement;
  for (const leaving of page.querySelectorAll(".toast.leaving")) leaving.remove();
  return page.textContent ?? "";
};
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
  routeOut = "163400000000";
  routesAsked = [];
  noPacks = false;
  oneApproval = false;
  creatorCan = undefined;
  net.swapsHere = true;
  // 1,634,000 BONK for 31 USDC, the same as the route quotes.
  worthAmount = "163400000000";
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
  sign.mockReset();
  tickerAnswer = () =>
    Response.json({ mint: BONK, name: "Bonk", symbol: "BONK", priceUsd: 0.000001902, change24h: 1.04 });
  holdSale = false;
  chain.owner = wallet;
  chain.down = false;
  connected = true;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path === "/api/cc/buyback") {
      if (holdSale) await new Promise(() => {});
      return Response.json({
        serializedTransaction: Buffer.from(saleBytes).toString("base64"),
        refundAmount: 31_000_000,
      });
    }
    if (path === "/api/cc/submitTransaction") throw new TypeError("Failed to fetch");
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    // A sale that takes two approvals is asked for as one first: that refused ask is not part of what the tests count.
    if (path.endsWith("/sell-quote") && !oneApproval)
      return Response.json({ code: "SALE_SWAP_UNFIT", error: "It takes two approvals." }, { status: 409 });
    if (init?.method === "POST" && path.startsWith("/api/checkout/")) posted.push({ path, body });
    if (path.endsWith("/cancel-approval")) return Response.json({});
    if (path.endsWith("/sell-quote")) return Response.json({ session, ...quoteBody });
    if (path.endsWith("/sell")) {
      session = sold({ swap: { signature: SALE, mint: BONK, amount: "163400000000", decimals: 5 } as never });
      return Response.json(
        { code: "SALE_SENT", session: { ...revealed, salePending: SALE } },
        { status: 202 },
      );
    }
    if (path === `/api/tokens/${BONK}/packs`)
      return Response.json({
        token: { mint: BONK, symbol: "BONK", name: "Bonk", decimals: 5 },
        packs: noPacks ? [] : [{ code: "pokemon_25" }],
        ...(creatorCan ? { creatorCan } : {}),
        swapsLive,
        checkedAt: Date.now(),
      });
    if (path.startsWith("https://lite-api.jup.ag/swap/v1/quote?")) {
      const q = new URL(path).searchParams;
      routesAsked.push(q.get("amount") ?? "");
      if (routeOut === null) return Response.json({ error: "No routes found" }, { status: 400 });
      return Response.json({
        inputMint: q.get("inputMint"),
        outputMint: q.get("outputMint"),
        swapMode: "ExactIn",
        routePlan: [
          { swapInfo: { inputMint: q.get("inputMint"), outputMint: q.get("outputMint") }, percent: 100 },
        ],
        inAmount: q.get("amount"),
        outAmount: routeOut,
        otherAmountThreshold: routeOut,
        priceImpactPct: "0.001",
      });
    }
    if (path === `/api/checkout/sessions/${id}`) return Response.json({ session });
    if (path === `/api/tokens/${BONK}/ticker`) return tickerAnswer();
    if (path === `/api/checkout/sessions/${otherId}`)
      return Response.json({ session: { ...revealed, id: otherId, card: { ...card, address: OTHER_CARD } } });
    if (path.startsWith("/api/checkout/cards/")) {
      const asked = decodeURIComponent(path.slice("/api/checkout/cards/".length));
      return Response.json({ origin: origins.find((o) => o.card === asked) ?? null });
    }
    if (path.startsWith(`/api/checkout/sessions/${id}/deposit-token?amount=`))
      return Response.json({
        quote: {
          mint: BONK,
          symbol: "BONK",
          decimals: 5,
          amount: worthAmount,
          value: "$31.00",
          verdict: "can-pay",
        },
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
    if (path.endsWith("/swap"))
      return Response.json({ session: sold({ swapPending: "7".repeat(88) }) }, { status: 202 });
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

const USDC_LINK = "or sell for $31 USDC";
/** The gold actions on the Card's sale. */
const gold = () => document.querySelector<HTMLButtonElement>(".owned-sale .btn.primary");

it("names the amount of the token on the gold Sell, the dollars beside it, the USDC sale as a line under it, then Keep", async () => {
  await mount();
  const [usdc, keep] = [USDC_LINK, "Keep"].map(button);
  expect([gold(), usdc, keep].every((b) => b && !b.disabled)).toBe(true);
  expect(gold()?.querySelector(".btn-label")?.textContent).toBe("Sell for 1,634,000 BONK");
  expect(gold()?.querySelector(".btn-detail")?.textContent).toBe("about $31");
  expect(document.querySelectorAll(".owned-sale .btn.primary")).toHaveLength(1);
  // the USDC sale is a line of text, not a second button the width of the column
  expect(usdc?.className).toContain("text");
  expect(usdc?.className).not.toContain("sale-row");
  const order = [...document.querySelectorAll("button")];
  expect(order.indexOf(gold() as HTMLButtonElement)).toBeLessThan(order.indexOf(usdc as HTMLButtonElement));
  expect(order.indexOf(usdc as HTMLButtonElement)).toBeLessThan(order.indexOf(keep as HTMLButtonElement));
  expect(text()).not.toContain("Selling is final");
});

it("draws Keep as the same kind of button as the USDC line, so hover, focus and press look the same on both", async () => {
  await mount();
  const kind = (b: HTMLButtonElement | undefined, own: string) =>
    [...(b?.classList ?? [])].filter((c) => c !== own).sort();
  const [usdc, keep] = [USDC_LINK, "Keep"].map(button);
  expect(keep?.classList.contains("owned-keep")).toBe(true);
  expect(kind(keep, "owned-keep")).toEqual(kind(usdc, "owned-sell-usdc"));
  expect(kind(keep, "owned-keep")).toEqual(["btn", "quiet", "text"]);
});

it("says nothing about a failed swap where one approval sells, and says two approvals only once the sale is known to take two", async () => {
  net.swapsHere = false;
  await mount();
  expect(gold()?.querySelector(".btn-label")?.textContent).toBe("Sell for 1,634,000 BONK");
  expect(text()).not.toMatch(/If the swap fails|Two approvals/);
  net.swapsHere = true;
  await mount();
  expect(text()).not.toMatch(/If the swap fails|Two approvals/);
  // Kasor cannot build this sale and its swap as one transaction: the sale runs as two, and says so.
  holdSale = true;
  await tapGold();
  expect(text()).toContain(
    "Two approvals: the sale, then the swap. If the swap fails you hold the USDC and can swap again.",
  );
  expect(text()).not.toContain("you keep the USDC");
});

it("shows one combined receipt without fallback words or a second sheet", async () => {
  oneApproval = true;
  await mount();
  await tapGold();
  expect(text()).not.toMatch(/Two approvals|If the swap fails/);
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(onSold).toHaveBeenCalledTimes(1);
});

it("makes the USDC sale the gold action when no sale for the token can be offered", async () => {
  swapsLive = false;
  await mount();
  expect(gold()).toBe(button("Sell for $31"));
  expect(gold()?.querySelector(".btn-detail")?.textContent).toBe("USDC");
  expect(button(USDC_LINK)).toBeUndefined();
  expect(text()).toContain("No swap into this token is available right now. You keep the USDC.");
  expect(document.querySelector(".owned-worth")?.textContent).toContain("Worth about 1,634,000");
  expect(document.querySelector(".owned-worth a")?.textContent).toBe("Price data by CoinGecko");
});

it("makes the USDC sale the gold action, with one quiet line, when no route takes the sale on mainnet", async () => {
  routeOut = null;
  await mount();
  expect(button("Sell for BONK")).toBeUndefined();
  expect(gold()).toBe(button("Sell for $31"));
  expect(text()).toContain("No swap into this token is available right now. You keep the USDC.");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(text()).not.toMatch(/try again/i);
});

it("sells into a token its creator can still mint, and says so on one quiet line", async () => {
  creatorCan = "BONK's creator can still mint more of it.";
  await mount();
  expect(routesAsked).toEqual(["31000000"]);
  expect(gold()).toBe(button("Sell for BONK"));
  expect(text()).toContain(creatorCan);
  expect(text()).not.toContain("You keep the USDC.");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("asks the swap route for the sale's own size, and names on the gold button what that route pays", async () => {
  // CoinGecko's price says 1,634,000 BONK; the route pays 1,500,000. They disagree by 8% and nothing is refused.
  routeOut = "150000000000";
  await mount();
  expect(routesAsked).toEqual(["31000000"]);
  expect(gold()).toBe(button("Sell for BONK"));
  expect(gold()?.textContent).toContain("1,500,000");
});

it("offers the token sale whatever the token's Pack list says: a token with no Pack on sale still sells into", async () => {
  noPacks = true;
  await mount();
  expect(gold()).toBe(button("Sell for BONK"));
});

it("leaves out the token sale when the checkout pays out in USDC", async () => {
  session = { ...revealed, destination: null };
  await mount();
  expect(gold()).toBe(button("Sell for $31"));
  expect(button(USDC_LINK)).toBeUndefined();
  expect(text()).not.toContain("Selling is final");
  expect(text()).not.toContain("You keep the USDC.");
});

it("shows the Card's own screen when no checkout names it", async () => {
  await mount(null);
  expect(button("Keep")).toBeUndefined();
  expect(button("Sell for $31")).toBeDefined();
  expect(posted).toEqual([]);
});

it("sells for USDC through the checkout and keeps the USDC she chose, with no swap sheet", async () => {
  await mount();
  await click("Sell for $31");
  await settle(60);
  expect(onSold).toHaveBeenCalledTimes(1);
  expect(document.querySelector("dialog[open]")).toBeNull();
});

function recordRequests() {
  const requests: unknown[] = [];
  const original = fetch;
  const prefix = `/api/checkout/sessions/${id}`;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).startsWith(prefix))
      requests.push([
        init?.method,
        String(url).slice(prefix.length),
        init?.body ? JSON.parse(String(init.body)) : undefined,
      ]);
    return original(url, init);
  });
  return requests;
}

const tapGold = async () => {
  await act(async () => gold()?.click());
  await settle(80);
};

it("shows the pending swap on the sold Card with no extra sheet", async () => {
  await mount();
  await tapGold();
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(document.querySelector(".sold-from")?.textContent).toBe("On its way into BONK.");
});

it("stops at the swap's terms when the quote pays more than 5% under the amount on the button", async () => {
  // The route quoted 1,800,000 BONK when the button was drawn; by the swap it pays 1,634,000.
  routeOut = "180000000000";
  await mount();
  expect(gold()?.textContent).toBe("Sell for 1,800,000 BONKabout $31");
  await tapGold();
  expect(posted.map((p) => p.path.split("/").pop())).toEqual(["sold", "swap-quote"]);
  expect(sign.mock.calls).toEqual([[saleBytes]]);
  expect(document.querySelector("dialog[open]")).toBeNull();
  const panel = document.querySelector(".sold-swap");
  expect(panel?.closest("main")?.querySelector('img[alt="CoinGecko API"]')).toBeNull();
  expect(panel?.getAttribute("aria-label")).toBe("Swap into BONK");
  const words = panel?.textContent ?? "";
  for (const shown of [
    "This swap pays about 1,634,000 BONK, less than the 1,800,000 BONK shown. Approve it or keep your USDC.",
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

it("leaves the USDC and offers a fresh quote alone once a quote expires", async () => {
  session = sold();
  await mount();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await click("Get a quote into BONK");
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
    expect(text()).toContain(
      "The quote expired. Your USDC is still in your wallet. Get a fresh quote to swap.",
    );
    expect(button("Get a quote into BONK")).toBeDefined();
    expect(posted.map((p) => p.path.split("/").pop())).toEqual(["swap-quote"]);
  } finally {
    vi.useRealTimers();
  }
});

it("on devnet sells for USDC under the same gold button, then shows the sold Card with no sheet over it", async () => {
  net.swapsHere = false;
  swapsLive = false;
  await mount();
  expect(gold()?.textContent).toBe("Sell for 1,634,000 BONKabout $31");
  expect(text()).not.toContain("Devnet has no swaps");
  await tapGold();
  session = sold({ rehearsedSwap: { mint: BONK, amount: worthAmount, decimals: 5, rehearsed: true } });
  worthAmount = "1";
  await mount();
  expect(posted[0]?.body.sellFor).toBe("token");
  expect(posted.map((p) => p.path.split("/").pop())).toEqual(["sold"]);
  expect(onSold).toHaveBeenCalled();
  expect(document.querySelector("dialog[open]")).toBeNull();
  const screen = document.querySelector(".sold-sale")?.textContent ?? "";
  expect(screen).toContain("31.00 USDC");
  expect(screen).toContain("1,634,000 BONK");
  expect(screen).toContain("From 31.00 USDC");
  expect(screen).not.toMatch(/Worth about|Keep USDC|Swap into/);
  expect(screen).not.toMatch(/BONK (is )?in your wallet/);
  expect(screen).not.toMatch(/simulated/i);
  expect(document.querySelector<HTMLAnchorElement>(".sold-next")?.getAttribute("href")).toBe(
    `/tokens/${BONK}`,
  );
});

it("offers no token sale on devnet for a token with no price", async () => {
  net.swapsHere = false;
  worthAmount = "0";
  await mount();
  expect(button("Sell for BONK")).toBeUndefined();
  // with no sale for the token, the USDC sale is the main action
  expect(gold()).toBe(button("Sell for $31"));
});

it("keeps the Card through the checkout, then shows Your Cards", async () => {
  await mount();
  await click("Keep");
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

it("keeps the USDC when she declines the swap's offer on the sold screen, then offers the next rip", async () => {
  session = sold();
  await mount();
  await click("Keep USDC");
  await mount();
  expect(document.querySelector(".sold-swap")).toBeNull();
  expect(document.querySelector<HTMLAnchorElement>(".sold-next")?.getAttribute("href")).toBe(
    `/tokens/${BONK}`,
  );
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

it("remembers the token page when the Card is opened later without its checkout in the address", async () => {
  origins = [{ card: card.address, session: id, token: BONK, page: "p" }];
  session = { ...revealed, state: "kept" };
  page = borrowOn;
  await mount(null);
  expect(button("Sell for BONK")).toBeDefined();
  expect(text()).not.toContain("Data powered by");
  expect(document.querySelector<HTMLAnchorElement>(`a[href="/tokens/${BONK}"]`)?.textContent).toContain(
    "Bonk Packs",
  );
  expect(borrowButton()).toBeDefined();
});

it("treats a Card no checkout names as one from Kasor's own Packs, with no Borrow", async () => {
  origins = [];
  await mount(null);
  expect(borrowButton()).toBeUndefined();
  expect(document.querySelector(".owned-origin")).toBeNull();
});

it("ignores a checkout in the address that delivered another Card, and reads the Card's own origin instead", async () => {
  session = { ...revealed, card: { ...card, address: "Another1111111111111111111111111111111111111" } };
  origins = [{ card: card.address, session: id, token: BONK, page: "p" }];
  page = borrowOn;
  await mount();
  expect(text()).not.toContain("Data powered by");
  expect(document.querySelector<HTMLAnchorElement>(`a[href="/tokens/${BONK}"]`)).not.toBeNull();
  expect(borrowButton()).toBeDefined();
});

/** The ribbon round the Card once its lazy ring has loaded. */
const ribbon = async () => {
  await vi.waitFor(() => expect(document.querySelector(".ring")).not.toBeNull());
  await settle();
  return document.querySelector<HTMLElement>(".ring")?.dataset ?? {};
};

it("carries the token on the ribbon straight after the rip, while the Card's record names no checkout yet", async () => {
  // Revealed as soon as the delivery is confirmed; the record of the Card counts it only once it is finalized.
  origins = [];
  await mount();
  expect(await ribbon()).toMatchObject({ ribbon: "token", ticker: "BONK $0.000001902 +1.0%" });
});

it("shows Kasor's wordmark while the token's price cannot be read, and the token once a later read lands", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    tickerAnswer = () => new Response(null, { status: 503 });
    await mount();
    expect(await ribbon()).toMatchObject({ ribbon: "kasor", ticker: "Kasor" });
    tickerAnswer = () =>
      Response.json({ mint: BONK, name: "Bonk", symbol: "BONK", priceUsd: 0.000001902, change24h: 1.04 });
    await act(async () => vi.advanceTimersByTimeAsync(61_000));
    expect(await ribbon()).toMatchObject({ ribbon: "token", ticker: "BONK $0.000001902 +1.0%" });
  } finally {
    vi.useRealTimers();
  }
});

it("carries Kasor's wordmark for a Card from a USDC checkout", async () => {
  session = { ...revealed, destination: null };
  await mount();
  expect(await ribbon()).toMatchObject({ ribbon: "kasor", ticker: "Kasor" });
});

it("asks the Card's record again while it names no checkout, so a screen without the session finds the token", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    // Borrow drops the checkout from the address seconds after the rip, before the record counts the Card.
    origins = [];
    await mount(null);
    expect(await ribbon()).toMatchObject({ ribbon: "kasor" });
    origins = [{ card: card.address, session: id, token: BONK, page: null }];
    await act(async () => vi.advanceTimersByTimeAsync(11_000));
    expect(await ribbon()).toMatchObject({ ribbon: "token", ticker: "BONK $0.000001902 +1.0%" });
  } finally {
    vi.useRealTimers();
  }
});

const shelf = () => {
  origins = [{ card: card.address, session: id, token: BONK, page: null }];
};

it("offers the three choices when the undecided Card is opened from a shelf, with no checkout in the address", async () => {
  shelf();
  await mount(null);
  const [token, usdc, keep] = ["Sell for BONK", "Sell for $31", "Keep"].map(button);
  expect([token, usdc, keep].every((b) => b && !b.disabled)).toBe(true);
  expect(gold()).toBe(token);
  expect(text()).not.toContain("Worth about");
});

it("offers Sell for the token in gold and Sell for USDC on a kept Card, and no Keep", async () => {
  shelf();
  session = { ...revealed, state: "kept" };
  await mount(null);
  expect(gold()?.textContent).toBe("Sell for 1,634,000 BONKabout $31");
  expect(button("Sell for $31")?.disabled).toBe(false);
  expect(button("Keep")).toBeUndefined();
  expect(text()).not.toContain("Worth about");
});

it("lets a Borrow go on from a kept Card without asking the checkout again", async () => {
  origins = [{ card: card.address, session: id, token: BONK, page: "p" }];
  session = { ...revealed, state: "kept" };
  page = borrowOn;
  await mount(null);
  await act(async () => borrowButton()?.click());
  await settle();
  expect(posted).toEqual([]);
  expect(borrowed).toHaveBeenCalledTimes(1);
});

it.each([
  ["opened from a shelf", null],
  ["opened with the checkout in the address", id],
])("shows another wallet's checkout as the plain Card, %s", async (_, inAddress) => {
  shelf();
  session = { ...revealed, wallet: "Ben11111111111111111111111111111111111111111" };
  await mount(inAddress);
  expect(button("Sell for BONK")).toBeUndefined();
  expect(button("Keep")).toBeUndefined();
  expect(text()).not.toContain("This checkout is for the wallet");
  expect(button("Sell for $31")?.disabled).toBe(false);
});

it("stands nothing in for the choices while the Card's checkout is still looked for", async () => {
  shelf();
  let answer: (() => void) | undefined;
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/checkout/cards/")) await new Promise<void>((r) => (answer = r));
    return real(url, init);
  });
  await mount(null);
  expect(text()).not.toContain("Worth about");
  expect(button("Keep")).toBeUndefined();
  expect(button("Sell for $31")?.disabled).toBe(true);
  await act(async () => answer?.());
  await settle();
  expect(gold()).toBe(button("Sell for BONK"));
});

it("offers this Card's own checkout when the address names one that delivered another Card", async () => {
  shelf();
  await mount(otherId);
  expect(gold()).toBe(button("Sell for BONK"));
  expect(button("Keep")?.disabled).toBe(false);
});

it("offers no Keep on a kept Card while its sale is checked", async () => {
  shelf();
  session = { ...revealed, state: "kept", salePending: SALE };
  await mount(null);
  expect(button("Keep")).toBeUndefined();
});

/** Ana's checkout paid out in USDC, from Kasor's own token page. */
const inUsdc: PublicSessionView = { ...revealed, destination: null, source: "direct" };
let sends: number;
/** Collector Crypt builds the sale; its send never answers, as on a dropped connection. */
const withRealSale = (
  sold: (signature: string) => Response = () => Response.json({ session }, { status: 202 }),
) => {
  sends = 0;
  sign.mockImplementation(async (bytes: Uint8Array) => bytes);
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/cc/buyback")
      return Response.json({
        serializedTransaction: Buffer.from([1, ...Array(64).fill(7), 0, 1, 2]).toString("base64"),
        refundAmount: 31_000_000,
      });
    if (url === "/api/cc/submitTransaction") {
      sends++;
      throw new TypeError("Failed to fetch");
    }
    if (url.endsWith("/sold")) {
      const signature = JSON.parse(String(init?.body)).signature;
      session = { ...inUsdc, salePending: signature };
      return sold(signature);
    }
    return original(url, init);
  });
};
const sellUsdc = () => button("Sell for $31");

it("recovers a lost send response through the same signature and records only the finalized proceeds", async () => {
  session = inUsdc;
  withRealSale();
  await mount();
  await click("Sell for $31");
  expect(sends).toBe(1);
  const signature = session.salePending;
  if (!signature) throw new Error("No pending sale");
  await mount();
  expect(button("Selling your Card")?.disabled).toBe(true);
  expect(soldRecord(localStorage, wallet, card.address)).toBeUndefined();
  session = { ...inUsdc, state: "sold", sale: { signature, amount: "31000001" } };
  await mount();
  expect(soldRecord(localStorage, wallet, card.address)).toMatchObject({ signature, refund: "31000001" });
  expect(sign).toHaveBeenCalledTimes(1);
  expect(sends).toBe(1);
});

it("explains an unsuccessful sale and waits for proof Ana still owns the Card before a retry", async () => {
  session = { ...inUsdc, salePending: SALE };
  await mount();
  session = inUsdc;
  chain.owner = undefined;
  await mount();
  expect(sellUsdc()?.disabled).toBe(true);
  expect(text()).toContain("Checking Card ownership…");
  chain.owner = "Ben1111111111111111111111111111111111111111";
  await mount();
  expect(sellUsdc()?.disabled).toBe(true);
  expect(text()).toContain("This Card is no longer in this wallet.");
  chain.owner = wallet;
  await mount();
  expect(text()).toContain("Sale failed. The Card is still in your wallet.");
  expect(sellUsdc()?.disabled).toBe(false);
  expect(sign).not.toHaveBeenCalled();
});

it("does not take ownership from before this visit when this visit cannot read it", async () => {
  chain.down = true;
  session = inUsdc;
  await act(async () => {
    root = createRoot(host);
    // A copy from the last visit, restored or preloaded, says the Card was in Ana's wallet.
    root.client.setQueryData(cardInfoRead(card.address, wallet).queryKey, {
      standard: "core",
      borrowable: true,
      address: card.address,
      name: card.name,
      imageUrl: undefined,
      owner: wallet,
    });
    root.render(<Screen session={id} />);
  });
  await settle();
  expect(sellUsdc()?.disabled).toBe(true);
  expect(text()).toContain("Checking Card ownership…");
});

it("shows the Card's own screen, with its Buyback Price and no checkout choice, once it was kept", async () => {
  session = { ...inUsdc, state: "kept" };
  await mount();
  expect(button("Keep")).toBeUndefined();
  expect(sellUsdc()?.disabled).toBe(false);
  expect(posted).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("opens no simulated token receipt on devnet after Sell for USDC", async () => {
  net.swapsHere = false;
  swapsLive = false;
  session = sold();
  checkoutSellFor.keep(id, "usdc");
  await mount();
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(text()).not.toContain("no BONK was delivered");
  expect(button("Selling your Card")?.getAttribute("aria-busy")).toBe("true");
  expect(button("Selling your Card")?.textContent).not.toContain("USDC");
});

it("keeps the gold Sell busy while her sale for the token confirms and once it is final, until the sold screen draws (ticket 255)", async () => {
  // The sale is registered and still confirming: the token's amount is no longer read, the gold row stays.
  session = { ...revealed, salePending: SALE };
  checkoutSellFor.keep(id, "token");
  await mount();
  const busy = () => document.querySelector<HTMLButtonElement>('.owned-sale .btn[aria-busy="true"]');
  expect(busy()).toBe(gold());
  expect(busy()?.textContent).toBe("Selling your Card");
  expect(document.querySelectorAll('.owned-sale .btn[aria-busy="true"]')).toHaveLength(1);
  // Nothing beside it can be pressed, and nothing says the token cannot be sold for.
  expect([...document.querySelectorAll<HTMLButtonElement>(".owned-sale .btn")].every((b) => b.disabled)).toBe(
    true,
  );
  expect(text()).not.toContain("No swap into this token is available");
  expect(text()).not.toContain("Worth about");
  // Final, and the screen has not read the Card again yet (also after a reload here).
  session = sold();
  await mount();
  expect(onSold).toHaveBeenCalled();
  expect(busy()).toBe(gold());
  expect(busy()?.textContent).toBe("Selling your Card");
});

it("the gold Sell stays from her tap through the confirming sale, with no render without it (ticket 255)", async () => {
  await mount();
  const seen: boolean[] = [];
  const look = new MutationObserver(() =>
    seen.push(document.querySelector('.owned-sale .btn.primary[aria-busy="true"]') !== null),
  );
  look.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
  await click("Sell for BONK");
  await settle(100);
  look.disconnect();
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every(Boolean)).toBe(true);
});

it("keeps the USDC line a line while her USDC sale runs, the gold row still over it", async () => {
  await mount();
  const seen: { line: boolean; goldOver: boolean }[] = [];
  const look = new MutationObserver(() => {
    const busy = document.querySelector('.owned-sale .btn[aria-busy="true"]');
    if (!busy) return;
    seen.push({
      line: busy.classList.contains("text"),
      goldOver: document.querySelector<HTMLButtonElement>(".owned-sale .sale-row.primary")?.disabled === true,
    });
  });
  look.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
  await click("Sell for $31");
  await settle(100);
  look.disconnect();
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((s) => s.line && s.goldOver)).toBe(true);
});

it("offers no sale on another device, which holds no secret, and lets the wallet resume it", async () => {
  checkoutSecrets.forget(id);
  session = inUsdc;
  await mount();
  expect(sellUsdc()?.disabled).toBe(true);
  expect(button("Keep")?.disabled).toBe(true);
  expect(text()).toContain("Connect the original wallet and sign a message to resume here.");
  expect(button("Resume with wallet")).toBeDefined();
  expect(text()).not.toContain("sell the Card from Your Cards");
});

it("never offers a finalized sale again on another device", async () => {
  checkoutSecrets.forget(id);
  session = { ...inUsdc, state: "sold", sale: { signature: SALE, amount: "31000000" } };
  await mount();
  expect(
    [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Sell") && !b.disabled),
  ).toBe(false);
  expect(text()).not.toContain("sell the Card from Your Cards");
});

it("replaces a lost signature acknowledgement with the outcome once the server resolves it", async () => {
  session = inUsdc;
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/sold")) {
      session = { ...inUsdc, salePending: SALE };
      throw new TypeError("Failed to fetch");
    }
    return original(url, init);
  });
  await mount();
  await click("Sell for $31");
  expect(text()).not.toContain("Failed to fetch");
  session = inUsdc;
  await act(async () => {
    await root?.client.refetchQueries({ type: "active" });
  });
  await settle();
  expect(text()).toContain("Sale failed. The Card is still in your wallet.");
  expect(text()).not.toContain("Failed to fetch");
  expect(sellUsdc()?.disabled).toBe(false);
});

it("does not register or send a sale if the wallet changes during approval", async () => {
  session = inUsdc;
  withRealSale();
  sign.mockImplementationOnce(async (bytes: Uint8Array) => {
    connected = false;
    return bytes;
  });
  await mount();
  await click("Sell for $31");
  expect(sign).toHaveBeenCalledTimes(1);
  expect(session.salePending).toBeUndefined();
  expect(sends).toBe(0);
});

it("lets the wallet resume on the first device after another device rotated its secret", async () => {
  session = inUsdc;
  keepAnswer = () => Response.json({ code: "WRONG_SECRET", error: "Old secret" }, { status: 401 });
  await mount();
  await click("Keep");
  expect(button("Resume with wallet")).toBeDefined();
  expect(checkoutSecrets.of(id)).toBeUndefined();
  expect(push).not.toHaveBeenCalled();
});

it("still offers Keep when the Card has no Buyback Price, and sells nothing", async () => {
  session = inUsdc;
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url.endsWith("/bulk")
      ? Response.json({ results: [{ nftAddress: card.address, available: false }] })
      : original(url, init),
  );
  await mount();
  expect(button("Keep")?.disabled).toBe(false);
  await act(async () => sellUsdc()?.click());
  await settle();
  expect(posted).toEqual([]);
  expect(sign).not.toHaveBeenCalled();
});

it("does not label a sale with an estimate for a different mint", async () => {
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url.includes("/deposit-token?")
      ? Response.json({
          quote: {
            mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
            symbol: "OTHER",
            amount: "47000000",
            decimals: 6,
          },
        })
      : original(url, init),
  );
  await mount();
  expect(text()).not.toContain("OTHER");
  expect(sellUsdc()?.disabled).toBe(false);
});

it("shows a swapped sale as the token received from its USDC, with the sale's and the swap's transactions", async () => {
  const SWAPPED = "8".repeat(88);
  session = sold({ swap: { signature: SWAPPED, mint: BONK, amount: "163398765432", decimals: 5 } });
  await mount();
  expect(document.querySelector("dialog[open]")).toBeNull();
  const screen = document.querySelector(".sold-sale")?.textContent ?? "";
  // Rounded for reading; the exact figure is on the swap's Explorer link.
  expect(document.querySelector(".sold-got")?.textContent).toBe("1,633,987 BONK");
  expect(screen).toContain("From 31.00 USDC");
  const links = [...document.querySelectorAll<HTMLAnchorElement>(".sold-links a")].map((a) => a.href);
  expect(links.some((h) => h.includes(SALE))).toBe(true);
  expect(links.some((h) => h.includes(SWAPPED))).toBe(true);
  expect(document.querySelector(".sold-next")?.textContent).toBe("Rip another Pack");
});

function answer(path: string, reply: () => Response) {
  const original = fetch;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    String(url) === `/api/checkout/sessions/${id}/${path}` ? reply() : original(url, init),
  );
}
const rejected = () => Object.assign(new Error("User rejected the request."), { code: 4001 });
async function declineSwap() {
  sign.mockImplementationOnce(async (bytes) => bytes).mockRejectedValueOnce(rejected());
  await mount();
  await tapGold();
  expect(sign.mock.calls).toEqual([[saleBytes], [Uint8Array.of(116, 120)]]);
  expect(text()).toContain("You declined in your wallet. Your USDC is still in it.");
  expect(button("Get a quote into BONK")?.disabled).toBe(false);
  expect(button("Keep USDC")?.disabled).toBe(false);
}

it.each([false, true])(
  "a failed Keep USDC preserves the original token offer on a fresh quote (short %s)",
  async (short) => {
    await declineSwap();
    answer("keep-usdc", () => Response.json({ error: "Keep failed." }, { status: 503 }));
    await click("Keep USDC");
    expect(text()).toContain("Keep failed.");
    if (short)
      answer("swap-quote", () =>
        Response.json({
          session,
          ...quoteBody,
          quote: { ...quoteBody.quote, outAmount: "140000000000", minOut: "139000000000" },
        }),
      );
    await click("Get a quote into BONK");
    if (short) {
      expect(text()).toContain("This swap pays about 1,400,000 BONK, less than the 1,634,000 BONK shown.");
      expect(sign).toHaveBeenCalledTimes(2);
      expect(button("Swap into BONK")?.disabled).toBe(false);
    } else {
      expect(sign).toHaveBeenCalledTimes(3);
      expect(text()).toContain("On its way into BONK.");
    }
  },
);

function strictScreen() {
  const client = newDataClient();
  client.setQueryData(tokenCheckoutRead(id).queryKey, session);
  const renderer = reactRoot(host);
  root = {
    client,
    render: (node) => renderer.render(<StrictMode>{withData(node, client)}</StrictMode>),
    unmount() {
      renderer.unmount();
      client.clear();
    },
  };
  return root;
}
it("notifies the Card screen once per visit to an already cached sold Card under StrictMode", async () => {
  session = sold();
  const screen = strictScreen();
  for (const visit of [1, 2]) {
    await act(async () => screen.render(<Screen key={visit} session={id} />));
    await settle();
    expect(onSold).toHaveBeenCalledTimes(visit);
  }
});

it("StrictMode subscribes again and completes the token sale with exactly one approval for each transaction", async () => {
  const f = checkoutPorts(revealed);
  f.two();
  const lifecycle: string[] = [];
  const watch = f.ports.cache.watch;
  f.ports.cache.watch = (listener) => {
    lifecycle.push("mount");
    const stop = watch(listener);
    return () => {
      lifecycle.push("unmount");
      stop();
    };
  };
  const adapter = vi.spyOn(checkoutAdapter, "browserPorts").mockReturnValue(f.ports);
  try {
    const screen = strictScreen();
    await act(async () => screen.render(<Screen session={id} />));
    await settle();
    expect(lifecycle).toEqual(["mount", "unmount", "mount"]);
    await tapGold();
    expect(f.ports.cache.current()?.salePending).toBe("signature");
    await act(async () => f.put(sold()));
    expect(text()).toContain("On its way into BONK.");
    await act(async () =>
      f.put(sold({ swap: { signature: "swap-signature", mint: BONK, amount: worthAmount, decimals: 5 } })),
    );
    expect(document.querySelector(".sold-sale")?.textContent).toContain("1,634,000 BONK");
    expect(f.log).toEqual([
      "read",
      "owner",
      "sell-quote",
      "sign sale",
      "sold",
      `submit ${card.address} 31000000`,
      "refresh",
      "swap-quote",
      "sign swap",
      "swap",
    ]);
    expect(f.requests).toEqual([
      ["GET", `/api/checkout/sessions/${id}`],
      ["POST", `/api/checkout/sessions/${id}/sell-quote`, { secret: "secret" }],
      [
        "POST",
        `/api/checkout/sessions/${id}/sold`,
        { signature: "signature", secret: "secret", sellFor: "token" },
      ],
      ["GET", `/api/checkout/sessions/${id}`],
      ["POST", `/api/checkout/sessions/${id}/swap-quote`, { secret: "secret" }],
      [
        "POST",
        `/api/checkout/sessions/${id}/swap`,
        { secret: "secret", approvalId: "approval", signedTransaction: "DA==" },
      ],
    ]);
  } finally {
    adapter.mockRestore();
  }
});

it("keeps all three labels after declining a combined sale", async () => {
  oneApproval = true;
  sign.mockRejectedValueOnce(rejected());
  await mount();
  await tapGold();
  expect(text()).toContain("You declined in your wallet. You still hold the Card.");
  expect(gold()?.querySelector(".btn-label")?.textContent).toBe("Sell for 1,634,000 BONK");
  expect(button(USDC_LINK)?.textContent).toBe(USDC_LINK);
  expect(button("Keep")?.textContent).toBe("Keep");
  expect(posted.map((p) => p.path)).toEqual([
    `/api/checkout/sessions/${id}/sell-quote`,
    `/api/checkout/sessions/${id}/cancel-approval`,
  ]);
});
it("shows both token amounts when the combined sale pays short", async () => {
  oneApproval = true;
  routeOut = "180000000000";
  await mount();
  await tapGold();
  expect(text()).toContain("This swap pays about 1,634,000 BONK, less than the 1,800,000 BONK shown.");
  expect(sign).not.toHaveBeenCalled();
  await tapGold();
  expect(sign).toHaveBeenCalledTimes(1);
});
it("renders a route refusal without asking the wallet", async () => {
  answer("sell-quote", () =>
    Response.json({ code: "NO_SWAP", error: "No route can take this sale right now." }, { status: 503 }),
  );
  await mount();
  await tapGold();
  expect(text()).toContain("No route can take this sale right now.");
  expect(sign).not.toHaveBeenCalled();
});
it.each([
  ["SWAP_REFUSED", "The route moved. Your USDC is still in your wallet."],
  ["SWAP_EXPIRED", "The quote expired. Your USDC is still in your wallet. Get a fresh quote to swap."],
])("offers a quote and Keep after %s", async (code, message) => {
  session = sold();
  answer("swap", () => Response.json({ code, error: "The route moved." }, { status: 409 }));
  await mount();
  await click("Get a quote into BONK");
  await click("Swap into BONK");
  expect(text()).toContain(message);
  expect(button("Get a quote into BONK")?.disabled).toBe(false);
  expect(button("Keep USDC")?.disabled).toBe(false);
});
it("polls a pending swap and offers both choices if it did not land", async () => {
  session = sold({ swapPending: "7".repeat(88) });
  await mount();
  expect(document.querySelector(".sold-from")?.textContent).toBe("On its way into BONK.");
  const requests = recordRequests();
  session = sold();
  await settle(3300);
  expect(requests).toContainEqual(["GET", "", undefined]);
  expect(text()).toContain(
    "The swap did not go through. Your USDC is still in your wallet. Get a fresh quote to try again.",
  );
  expect(button("Get a quote into BONK")?.disabled).toBe(false);
  expect(button("Keep USDC")?.disabled).toBe(false);
});
it("approves the exact sale and swap bytes from the kept Card's gold button", async () => {
  shelf();
  session = { ...revealed, state: "kept" };
  await mount(null);
  await tapGold();
  expect(sign.mock.calls).toEqual([[saleBytes], [Uint8Array.of(116, 120)]]);
  expect(posted.map((p) => p.path.split("/").pop())).toEqual(["sold", "swap-quote", "swap"]);
  expect(posted[0]?.body).toEqual({ signature: SALE, secret: "secret", sellFor: "token" });
});

it("caps the sale countdown at the Buyback Window using server time even with a skewed phone clock", async () => {
  const original = fetch;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    url.endsWith("/bulk")
      ? Response.json({
          results: [
            {
              nftAddress: card.address,
              available: true,
              amount: "31000000",
              buybackExpiresAt: new Date(1800000007000).toISOString(),
            },
          ],
        })
      : original(url, init),
  );
  session = { ...revealed, approval: { kind: "sale", seconds: 30, asOf: 1800000000000 } };
  await mount();
  expect(text()).toContain("try again in 7 seconds.");
});
it("reloads into a waiting sale without enabling another sale or Keep", async () => {
  session = { ...revealed, approval: { kind: "sale", seconds: 30, asOf: 1800000000000 } };
  await mount();
  expect(text()).toMatch(
    /Another sale approval is open. If your wallet shows no request, try again in \d+ seconds./,
  );
  expect(gold()?.disabled).toBe(true);
  expect(button("Keep")?.disabled).toBe(true);
  expect(posted).toEqual([]);
});
it("gets a fresh price for a stale approval before asking to sign again", async () => {
  oneApproval = true;
  answer("sell", () =>
    Response.json(
      { code: "APPROVAL_EXPIRED", error: "This approval expired or was cancelled. Get a fresh price." },
      { status: 409 },
    ),
  );
  await mount();
  await tapGold();
  expect(gold()?.textContent).toContain("Get a fresh price");
  await tapGold();
  expect(sign).toHaveBeenCalledTimes(1);
  expect(text()).toContain("That price expired. Here is the current one.");
});

it.each(["SALE_PENDING", "SESSION_ENDED", "SWAP_UNVERIFIED"])(
  "reconciles a stale second tab after Keep reports %s",
  async (code) => {
    await mount();
    expect(button("Keep")?.disabled).toBe(false);
    // Tab A submitted after tab B read the revealed Card.
    session =
      code === "SESSION_ENDED"
        ? sold()
        : code === "SALE_PENDING"
          ? { ...revealed, salePending: SALE }
          : { ...revealed, swapUnverified: true };
    keepAnswer = () => Response.json({ code, error: "Stale choice." }, { status: 409 });
    await click("Keep");
    expect(push).not.toHaveBeenCalled();
    expect(text()).not.toContain("Stale choice.");
    if (code === "SWAP_UNVERIFIED") {
      expect(text()).toContain(
        "We are checking this transaction by hand. You do not need to approve it again.",
      );
      expect(button("Keep")?.disabled).toBe(true);
      expect(gold()?.disabled).toBe(true);
      expect(onSold).not.toHaveBeenCalled();
      return;
    }
    if (code === "SALE_PENDING") {
      expect(button("Selling your Card")?.getAttribute("aria-busy")).toBe("true");
      expect(onSold).not.toHaveBeenCalled();
      session = sold();
      await settle(3300);
    }
    expect(onSold).toHaveBeenCalled();
    expect(document.querySelector(".sold-sale")?.textContent).toContain("31.00 USDC");
  },
);

it.each([true, false])("shows an unresolved swap even after Keep USDC (live swaps %s)", async (live) => {
  net.swapsHere = live;
  swapsLive = live;
  session = sold({ usdcKept: true, swapUnverified: true });
  await mount();
  const screen = document.querySelector(".sold-sale")?.textContent ?? "";
  expect(screen).toContain("could not be confirmed. Check your wallet");
  expect(screen).not.toMatch(/31.00 USDC|Received|You kept|in your wallet/);
  expect(button("Keep USDC")).toBeUndefined();
});

it.each(["sale", "swap"] as const)(
  "a %s the wallet never answers frees the Card's choices at the approval's expiry, and nothing is sent after it",
  async (kind) => {
    oneApproval = true;
    if (kind === "swap") session = sold();
    // The server holds the approval it handed out until it runs out or the page cancels it.
    const original = fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith(kind === "sale" ? "/sell-quote" : "/swap-quote")) {
        const answered = await original(url, init);
        session = { ...session, approval: { kind, seconds: 60, asOf: Date.now() } };
        return Response.json({ ...(await answered.json()), session });
      }
      if (path.endsWith("/cancel-approval")) session = { ...session, approval: undefined };
      return original(url, init);
    });
    await mount();
    let late: ((signed: Uint8Array) => void) | undefined;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      if (kind === "swap") await click("Get a quote into BONK");
      sign.mockImplementationOnce(() => new Promise<Uint8Array>((resolve) => (late = resolve)));
      if (kind === "sale") await tapGold();
      else await click("Swap into BONK");
      expect(sign).toHaveBeenCalledOnce();
      await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));
      await settle();
      expect(text()).toContain("This approval expired or was cancelled. Get a fresh price.");
      expect(text()).not.toContain("approval is open");
      if (kind === "sale") {
        expect(gold()?.disabled).toBe(false);
        expect(button("Keep")?.disabled).toBe(false);
      } else expect(button("Keep USDC")?.disabled).toBe(false);
      await act(async () => late?.(saleBytes));
      await settle();
      expect(posted.map((p) => p.path.split("/").pop())).not.toContain(kind === "sale" ? "sell" : "swap");
    } finally {
      vi.useRealTimers();
    }
  },
);
