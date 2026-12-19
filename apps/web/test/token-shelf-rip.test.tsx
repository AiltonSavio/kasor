// @vitest-environment happy-dom

import { address } from "@solana/kit";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/Toasts";
import { MintStore } from "@/components/tokens/MintStore";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import { usdcRead } from "@/lib/data/wallet";
import { soldRecord } from "@/lib/history";
import type { Pack } from "@/lib/packs";
import { NEUTRAL_SEAL } from "@/lib/tokenMedallion";
import type { AppWallet } from "@/lib/wallet/types";
import homePacks from "./fixtures/home/packs.json";
import { BEN_REPORT } from "./fixtures/token-pay";
import { createRoot, type Root } from "./helpers/dataRoot";
import { noPurchases } from "./helpers/purchases";
import { readFrom } from "./helpers/toasts";

/** The screen with the toasts it says things in: one tree, so a re-render keeps its state. */
const ToastedStore = () => (
  <ToastProvider>
    <MintStore mint={mint} />
  </ToastProvider>
);

const pack = (homePacks.packs as Pack[]).find((p) => p.code === "eionepiece_25");
if (!pack) throw new Error("The home fixture needs the One Piece $25 Pack");
const { code } = pack;
const other = { ...pack, code: "other_25", name: "Other Pack" };
let catalogue: Pack[];
const paymentRequest = vi.fn();
const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const id = "b".repeat(32);
const LOGO = "/dev/token-logos/square.png";
const sign = vi.fn(async (transaction: Uint8Array) => transaction);
// Ben's wallet from the token-pay fixtures: his verdicts answer the token sheet's read.
const ben = {
  name: "Ben",
  address: address(BEN_REPORT.wallet),
  signTransaction: sign,
  isCurrent: () => true,
};
let wallet: typeof ben | undefined;
let balance: bigint;
let balanceRead: Promise<void>;
/** Why a sale is not swapped into the token, when its creator can still mint or freeze it. */
let creatorCan: string | undefined;
/** What the server says about swaps: devnet has none, so a short wallet gets no token sheet. */
const net = vi.hoisted(() => ({ swapsLive: true }));
/** How many times the token's Pack report was read. */
let reportReads: number;
let stored: PublicSessionView | undefined;
let opens: unknown[];
let unexpected: string[];
let ripped: () => Promise<unknown>;
const openConnect = vi.fn();
const router = { replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() };
const rip = { setStage: vi.fn(), expect: vi.fn(), deliver: vi.fn(), fail: vi.fn() };
const begin = vi.fn((..._: unknown[]) => rip);
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/Dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
}));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({ begin }) }));
vi.mock("@/components/WalletContext", () => ({ useWallet: () => ({ wallet, openConnect }) }));
vi.mock("@/lib/chain", async (original) => ({
  ...(await original<typeof import("@/lib/chain")>()),
  usdcBalance: async () => {
    await balanceRead;
    return balance;
  },
}));
// A failed balance read fails at once: the retries' seconds of waiting are not what these tests are about.
vi.mock("@/lib/rpcRetry", async (original) => ({
  ...(await original<typeof import("@/lib/rpcRetry")>()),
  withRetries: <T,>(read: () => Promise<T>) => read(),
}));
vi.mock("@/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("@/lib/tokenSwap")>()),
  swapsOn: () => net.swapsLive,
}));
vi.mock("@/lib/flow", async (original) => ({
  ...(await original<typeof import("@/lib/flow")>()),
  ripPack: async (payer: AppWallet, requested: Pack) => {
    paymentRequest(requested.code);
    await payer.signTransaction(new Uint8Array([7]));
    return ripped();
  },
}));

const opened = (): PublicSessionView => ({
  id,
  kind: "public",
  state: "opened",
  wallet: ben.address,
  destination: mint,
  source: "direct",
  packs: [code],
});
const button = (words: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent.includes(words) && !b.disabled);
const wait = async (check: () => boolean, tries = 80) => {
  for (let n = 0; n < tries && !check(); n++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  expect(check(), seen() ?? "").toBe(true);
};
const click = async (words: string) => {
  await wait(() => !!button(words));
  await act(async () => button(words)?.click());
};

let host: HTMLElement;
const seen = () => readFrom(host);
let root: Root | undefined;
const mount = async () => {
  root = createRoot(host);
  await act(async () => root?.render(<ToastedStore />));
};
/** What the screen says in toasts and in its page together. */
const said = () => document.body.textContent ?? "";
const MISSING = "That Pack is no longer on this page.";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}`);
  wallet = ben;
  balance = 40_000_000n;
  balanceRead = Promise.resolve();
  creatorCan = undefined;
  net.swapsLive = true;
  reportReads = 0;
  stored = undefined;
  opens = [];
  catalogue = [pack];
  unexpected = [];
  ripped = () => new Promise(() => {});
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/purchases?")) return noPurchases(url);
    if (url === `/api/packs/${code}?view=cards`) return Response.json({ items: [] });
    if (url === "/api/packs") return Response.json({ packs: catalogue });
    if (url === `/api/tokens/${mint}`)
      return Response.json({
        mint,
        network: "mainnet",
        symbol: "BONK",
        name: "Bonk",
        decimals: 5,
        image: LOGO,
      });
    if (url.startsWith("/api/checkout/pages?")) return new Response(null, { status: 404 });
    if (url === `/api/tokens/${mint}/packs`) {
      reportReads++;
      return Response.json({
        token: { mint, symbol: "BONK", name: "Bonk" },
        checkedAt: Date.now(),
        swapsLive: net.swapsLive,
        ...(creatorCan ? { creatorCan } : {}),
        packs: [{ ...pack, franchise: pack.category.label }],
      });
    }
    if (url.startsWith("/api/tokens/verdicts?")) return Response.json(BEN_REPORT);
    if (url === "/api/checkout/sessions" && init?.method === "POST") {
      opens.push(JSON.parse(String(init.body)));
      stored = opened();
      return Response.json({ session: stored, secret: "secret" });
    }
    if (url === `/api/checkout/sessions/${id}`)
      return stored ? Response.json({ session: stored }) : new Response(null, { status: 404 });
    if (url === `/api/checkout/sessions/${id}/input`) return Response.json({ state: "none" });
    // A checkout's Card is priced and its owner read while the page sends her on to it.
    if (url === "/api/cc/buyback/available/bulk" && stored?.card)
      return Response.json({
        results: [{ nftAddress: stored.card.address, available: true, amount: 31_000_000 }],
      });
    if (url.startsWith(`/api/checkout/sessions/${id}/deposit-token?`) && stored?.card)
      return new Response(null, { status: 404 });
    unexpected.push(url);
    return new Response(null, { status: 404 });
  });
});
afterEach(() => {
  expect(unexpected).toEqual([]);
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  checkoutSecrets.forget(id);
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("retries a failed catalogue on Pack details and only reports a missing Pack after a successful read", async () => {
  window.history.replaceState(null, "", `/tokens/${mint}?pack=onepiece_50&details=1`);
  const request = fetch;
  let unavailable = true;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url === "/api/packs" && unavailable ? Response.json({}, { status: 503 }) : request(url, init),
  );

  const retry = "Retry loading Packs";
  const missing = "That Pack is no longer on this page.";
  vi.useFakeTimers();
  try {
    await mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4500);
    });
    expect(button(retry)).toBeTruthy();
    expect(said()).not.toContain(missing);

    unavailable = false;
    await act(async () => button(retry)?.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(said()).toContain(missing);
    expect(seen()).not.toContain(retry);
    expect(button(retry)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it("opens a link to a Pack that left the page on the page's first Pack, ready to Rip, and says so in a toast", async () => {
  window.history.replaceState(null, "", `/tokens/${mint}?pack=pokemon_50&entrance=telegram&details=1`);
  await mount();
  await wait(() => said().includes(MISSING));
  expect(host.textContent).not.toContain(MISSING);
  expect(host.querySelector(".pack-title")?.textContent).toBe(pack.name);
  expect(button("Rip · $")).toBeTruthy();
  expect(document.querySelector("title")).toBeNull();
});

it("shows Ben a Pack he paid for that never opened, and no Rip for it, on a page that names no checkout", async () => {
  const request = fetch;
  const paidAt = Date.now() - 3 * 3_600_000;
  const payment = `${"5".repeat(87)}1`;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url.startsWith("/api/purchases?")
      ? Response.json({
          network: "devnet",
          wallet: ben.address,
          seq: 7,
          purchases: [
            {
              id: "p1",
              revision: 4,
              network: "devnet",
              wallet: ben.address,
              packType: code,
              createdAt: paidAt,
              updatedAt: paidAt,
              payment: "paid",
              signature: payment,
              chain: { seen: "finalized", error: false },
              locksWallet: false,
              overdue: true,
              stuck: { kind: "not-opened", tryUntil: paidAt + 7_200_000, refundBy: paidAt + 11_400_000 },
            },
          ],
        })
      : request(url, init),
  );
  await mount();
  await wait(() => !!host.querySelector(".shelf-recovery"));

  const recovery = host.querySelector(".shelf-recovery");
  expect(recovery?.textContent).toContain("could not be opened in time");
  expect(recovery?.querySelector("a")?.getAttribute("href")).toContain(payment);
  const rip = host.querySelector<HTMLButtonElement>("main button.rip");
  expect(rip?.disabled).toBe(true);
  await act(async () => rip?.click());
  expect(opens).toEqual([]);
  expect(window.location.search).not.toContain("session=");
});

it("opens Connect from Rip without a wallet and stays on the token page", async () => {
  wallet = undefined;
  await mount();
  await click("Rip · $");
  expect(openConnect).toHaveBeenCalledOnce();
  expect(host.querySelector("a.rip")).toBeNull();
  expect(opens).toEqual([]);
  expect(router.push).not.toHaveBeenCalled();
  expect(window.location.pathname).toBe(`/tokens/${mint}`);
});

it("keeps the path, seal and retry button after a failed payment", async () => {
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}&entrance=telegram`);
  ripped = async () => {
    throw new Error("Pack payment failed.");
  };
  await mount();
  await wait(() => !!host.querySelector(".selected .pack-face svg image"));
  expect(host.querySelector(".selected .pack-face svg image")?.getAttribute("href")).toBe(LOGO);
  await click("Rip · $");
  await wait(() => seen().includes("Pack payment failed."));
  expect(opens).toEqual([{ wallet: ben.address, destination: mint, source: "direct" }]);
  expect(window.location.pathname).toBe(`/tokens/${mint}`);
  expect(new URLSearchParams(window.location.search).get("entrance")).toBe("telegram");
  expect(new URLSearchParams(window.location.search).get("session")).toBe(id);
  expect(new URLSearchParams(window.location.search).get("pack")).toBe(code);
  // The opening scene draws the same Pack: the token's logo and ticker, the plain seal if the logo cannot be drawn.
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ code }),
    expect.objectContaining({ sealImage: LOGO, sealPath: NEUTRAL_SEAL, sealName: "BONK" }),
  );
  expect(sign).toHaveBeenCalledOnce();
  expect(button("Rip · $")?.disabled).toBe(false);
  expect(router.push).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});

it("lands on the Card's screen with the checkout once the Card is delivered and leaves the shelf's address plain", async () => {
  const card = "Card1111111111111111111111111111111111111111";
  const reveal = { card: { address: card, name: "Otter" } };
  ripped = async () => reveal;
  rip.deliver.mockImplementation((_: unknown, open: () => void) => open());
  await mount();
  await click("Rip · $");
  await wait(() => router.push.mock.calls.length === 1);
  // The landing rule's own fallback link carries the checkout too.
  expect(begin).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ stayOnPage: false, session: id }),
  );
  expect(rip.deliver).toHaveBeenCalledWith(reveal, expect.any(Function));
  expect(router.push).toHaveBeenCalledWith(`/cards/${card}?session=${id}`);
  expect(window.location.search).toBe(`?pack=${code}`);
});

it.each([
  ["paid", { state: "paid", pack: { code, price: "25000000", signature: null } }, "opening"],
  ["confirming", { confirming: { code } }, "confirming"],
])(
  "waits on the token page for a %s checkout in the address, then lands on its Card",
  async (_, change, stage) => {
    const card = { address: "Card1111111111111111111111111111111111111111", name: "Otter", imageUrl: null };
    window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}&session=${id}`);
    checkoutSecrets.keep(id, "secret");
    stored = { ...opened(), ...change } as PublicSessionView;
    rip.deliver.mockImplementation((_: unknown, open: () => void) => open());
    await mount();
    await wait(() => begin.mock.calls.length === 1);
    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({ code }),
      expect.objectContaining({ stage, session: id, stayOnPage: false }),
    );
    expect(router.replace).not.toHaveBeenCalled();
    stored = { ...opened(), state: "revealed", card, pack: { code, price: "25000000", signature: "Pay1" } };
    await wait(() => router.push.mock.calls.length === 1, 500);
    expect(rip.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ card: expect.objectContaining({ address: card.address, name: "Otter" }) }),
      expect.any(Function),
    );
    expect(router.push).toHaveBeenCalledWith(`/cards/${card.address}?session=${id}`);
    // The Card's screen treats it as just ripped, as after a Rip here.
    expect(sessionStorage.getItem("kasor:just-ripped")).toContain(`${ben.address}:${card.address}`);
    expect(router.replace).not.toHaveBeenCalled();
    expect(begin).toHaveBeenCalledTimes(1);
    expect(opens).toEqual([]);
  },
  10_000,
);

it("closes the wait and lets go of a checkout that timed out before its Pack was paid", async () => {
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}&session=${id}`);
  checkoutSecrets.keep(id, "secret");
  stored = { ...opened(), confirming: { code } };
  await mount();
  await wait(() => begin.mock.calls.length === 1);
  stored = { ...opened(), state: "abandoned" };
  await wait(() => rip.fail.mock.calls.length === 1, 500);
  expect(rip.fail).toHaveBeenCalledWith(expect.stringContaining("timed out before its Pack was paid"));
  await wait(() => !window.location.search.includes("session="));
  expect(router.push).not.toHaveBeenCalled();
}, 10_000);

it("stays on the shelf with the refusal while a declined payment's reservation is still being cancelled", async () => {
  ripped = async () => {
    stored = { ...opened(), confirming: { code } };
    throw new Error("You declined in your wallet.");
  };
  await mount();
  await click("Rip · $");
  await wait(() => seen().includes("You declined in your wallet."));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  expect(router.replace).not.toHaveBeenCalled();
  expect(new URLSearchParams(window.location.search).get("session")).toBe(id);
});

it("says on the shelf that a paid Pack is still opening, and moves to its Card once it opens", async () => {
  const { PackStillOpening, STILL_OPENING } = await import("@/lib/flow");
  const card = { address: "Card1111111111111111111111111111111111111111", name: "Otter", imageUrl: null };
  ripped = async () => {
    stored = { ...opened(), state: "paid", pack: { code, price: "25000000", signature: "4".repeat(88) } };
    throw new PackStillOpening("purchase");
  };
  await mount();
  await click("Rip · $");
  await wait(() => seen().includes(STILL_OPENING));
  expect(host.querySelector(".shelf-recovery")?.textContent).toContain(STILL_OPENING);
  expect(seen().split(STILL_OPENING)).toHaveLength(2);
  expect(rip.fail).toHaveBeenCalledTimes(1);
  expect(begin).toHaveBeenCalledTimes(1);
  stored = {
    ...opened(),
    state: "revealed",
    card,
    pack: { code, price: "25000000", signature: "4".repeat(88) },
  };
  await wait(() => router.replace.mock.calls.length > 0, 500);
  expect(router.replace).toHaveBeenCalledWith(`/cards/${card.address}?session=${id}`);
}, 10_000);

it("waits for the USDC balance before choosing between the token sheet and paying", async () => {
  balance = 10_000_000n;
  let release = () => {};
  balanceRead = new Promise<void>((resolve) => {
    release = resolve;
  });
  await mount();
  await click("Rip · $");
  await wait(() => host.querySelector("button.rip")?.getAttribute("aria-busy") === "true");
  expect(begin).not.toHaveBeenCalled();
  release();
  await wait(() => seen().includes("A $25 Pack is paid in USDC, or in BONK."));
  expect(sign).not.toHaveBeenCalled();
});

it("reads nothing about the token for a Rip and says nothing of swaps, routes or prices under it", async () => {
  // What a token's creator can do is said beside the sale, on the Card's screen.
  creatorCan = "BONK's creator can still mint more of it.";
  await mount();
  await click("Rip · $");
  await wait(() => opens.length === 1);
  expect(reportReads).toBe(0);
  expect(seen()).not.toMatch(/swap|route|CoinGecko|disagree|try again|unavailable|creator/i);
});

it("reads the shortfall on Rip when short of USDC with no swaps, and starts nothing", async () => {
  net.swapsLive = false;
  balance = 10_000_000n;
  await mount();
  const short = () =>
    [...host.querySelectorAll<HTMLButtonElement>("button.rip")].find((b) => b.textContent.includes("more"));
  await wait(() => !!short());
  expect(short()?.textContent).toBe(`Need $${pack.price - 10} more`);
  expect(short()?.disabled).toBe(true);
  expect(seen()).toContain("Your balance is $10.");
  await act(async () => short()?.click());
  expect(opens).toEqual([]);
  expect(begin).not.toHaveBeenCalled();
  expect(seen()).not.toContain("A $25 Pack is paid in USDC, or in BONK.");
});

it("reads an unread balance again on Rip, says so while it stays unread, and opens nothing until it is read", async () => {
  balanceRead = Promise.reject(new Error("RPC down"));
  balanceRead.catch(() => undefined);
  await mount();
  await click("Rip · $");
  await wait(() => seen().includes("can't read your USDC balance"));
  expect(opens).toEqual([]);
  balanceRead = Promise.resolve();
  await click("Rip · $");
  await wait(() => opens.length === 1);
});

it.each(["/dev/token-logos/round.png", ""])(
  "carries the community title and logo (upload %s) from the shelf into the rip",
  async (upload) => {
    const original = fetch;
    const logo = upload || LOGO;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/checkout/pages?"))
        return Promise.resolve(
          Response.json({
            id: "club",
            revision: 1,
            draft: {
              mint,
              packs: [code],
              title: "Bonk Club",
              logo: upload,
              color: "#abcdef",
              ground: "#010203",
              social: "",
              finish: "Poster",
              wrapper: "unused",
            },
          }),
        );
      if (url === "/api/checkout/pages") return Promise.resolve(Response.json({}));
      return original(url, init);
    });
    await mount();
    await wait(() => !!host.querySelector(".selected .pack-face text"));
    expect(host.querySelector(".community-head")).toBeNull();
    expect(host.querySelector(".selected .pack-face svg image")?.getAttribute("href")).toBe(logo);
    expect(host.querySelector(".selected .pack-face text")?.textContent).toBe("BONK CLUB");
    await click("Rip · $");
    await wait(() => begin.mock.calls.length > 0);
    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({ code }),
      expect.objectContaining({ sealImage: logo, sealName: "Bonk Club", sealPath: NEUTRAL_SEAL }),
    );
  },
);
it.each(["revealed", "kept", "sold"] as const)(
  "resumes the exact Card address for %s and records finalized proceeds before navigation",
  async (state) => {
    const card = { address: "Card1111111111111111111111111111111111111111", name: "Otter", imageUrl: null };
    window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}&session=${id}`);
    checkoutSecrets.keep(id, "secret");
    stored = {
      ...opened(),
      state,
      card,
      sale: state === "sold" ? { signature: "Sale1", amount: "31000000" } : undefined,
    };
    await mount();
    await wait(() => router.replace.mock.calls.length > 0);
    expect(router.replace.mock.calls).toEqual([[`/cards/${card.address}?session=${id}`]]);
    if (state === "sold")
      expect(soldRecord(localStorage, ben.address, card.address)).toMatchObject({
        signature: "Sale1",
        refund: "31000000",
      });
  },
);
it.each(["kept", "wrong wallet", "no secret"])("cleans the exact shelf address for %s", async (reason) => {
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}&session=${id}`);
  if (reason !== "no secret") checkoutSecrets.keep(id, "secret");
  stored = {
    ...opened(),
    state: reason === "kept" ? "kept" : "opened",
    wallet: reason === "wrong wallet" ? "Other" : ben.address,
  };
  await mount();
  await wait(() => !window.location.search.includes("session="));
  expect(window.location.search).toBe(`?pack=${code}`);
  expect(router.replace).not.toHaveBeenCalled();
});

it.each(["catalogue removal", "address change"])(
  "never buys a replacement after a queued Rip and %s",
  async (reason) => {
    let release = () => {};
    balanceRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    catalogue = [pack, other];
    const removal = reason === "catalogue removal";
    window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}${removal ? "&details=1" : ""}`);
    await mount();
    await click("Rip · $");
    await wait(() => host.querySelector("button.rip")?.getAttribute("aria-busy") === "true");
    if (removal) {
      catalogue = [other];
      await act(async () => {
        await root?.client.invalidateQueries({ queryKey: ["packs"] });
      });
    } else {
      window.history.replaceState(null, "", `/tokens/${mint}?pack=${other.code}`);
      await act(async () => root?.render(<ToastedStore />));
    }
    await wait(() => host.querySelector(".pack-title")?.textContent === other.name);
    release();
    await wait(() => root?.client.getQueryData(usdcRead(ben.address).queryKey) === balance);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(opens).toEqual([]);
    expect(paymentRequest).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
    expect(button("Rip · $")).toBeTruthy();
  },
);
it("closes the payment sheet when its Pack leaves the selection and keeps it closed on return", async () => {
  balance = 10000000n;
  catalogue = [pack, other];
  await mount();
  await click("Rip · $");
  const sheet = "A $25 Pack is paid in USDC, or in BONK.";
  await wait(() => seen().includes(sheet));
  for (const selected of [other, pack]) {
    window.history.replaceState(null, "", `/tokens/${mint}?pack=${selected.code}&session=${id}`);
    await act(async () => root?.render(<ToastedStore />));
    expect(seen()).not.toContain(sheet);
  }
  expect(sign).not.toHaveBeenCalled();
});
it.each([0, 1])(
  "waits for a refresh before declaring a Pack missing from a cache with %i Packs",
  async (count) => {
    window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}&details=1`);
    const request = fetch;
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === "/api/packs") await pending;
      return request(url, init);
    });
    root = createRoot(host);
    root.client.setQueryData(["packs"], count ? [other] : [], { updatedAt: Date.now() - 3600000 });
    await act(async () => root?.render(<ToastedStore />));
    await wait(() => !!host.querySelector(".tk-token"));
    expect(root.client.isFetching({ queryKey: ["packs"] })).toBe(1);
    expect(said()).not.toContain(MISSING);
    expect(host.querySelector("button.rip")).toBeNull();
    release();
    await wait(() => host.querySelector(".mint-pack .pack-title")?.textContent === pack.name);
  },
);

it.each(["queued", "immediate"])(
  "keeps the fallback Pack selected across catalogue refreshes (%s Rip)",
  async (mode) => {
    window.history.replaceState(null, "", `/tokens/${mint}?pack=gone&details=1`);
    const held = Promise.withResolvers<void>();
    if (mode === "queued") balanceRead = held.promise;
    await mount();
    await wait(() => said().includes(MISSING));
    if (mode === "immediate")
      await wait(() => root?.client.getQueryData(usdcRead(ben.address).queryKey) === balance);
    const request = fetch;
    const refresh = Promise.withResolvers<void>();
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === "/api/packs") await refresh.promise;
      return request(url, init);
    });
    await click("Rip · $");
    if (mode === "queued") {
      await wait(() => host.querySelector("button.rip")?.getAttribute("aria-busy") === "true");
      await act(async () => {
        void root?.client.invalidateQueries({ queryKey: ["packs"] });
      });
    }
    await wait(() => !said().includes(MISSING));
    expect(root?.client.isFetching({ queryKey: ["packs"] })).toBe(1);
    expect.soft(host.querySelector(".pack-title")?.textContent).toBe(pack.name);
    expect.soft(said()).not.toContain(MISSING);
    await act(async () => refresh.resolve());
    if (mode === "queued") await wait(() => said().includes(MISSING));
    await act(async () => held.resolve());
    await wait(() => sign.mock.calls.length === 1);
    expect(paymentRequest).toHaveBeenCalledExactlyOnceWith(code);
    expect(opens).toHaveLength(1);
  },
);

it("waits for an empty cached catalogue to refresh without a Pack parameter", async () => {
  window.history.replaceState(null, "", `/tokens/${mint}`);
  const request = fetch;
  const refresh = Promise.withResolvers<void>();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/packs") await refresh.promise;
    return request(url, init);
  });
  root = createRoot(host);
  root.client.setQueryData(["packs"], [], { updatedAt: Date.now() - 3600000 });
  await act(async () => root?.render(<ToastedStore />));
  await wait(() => !!host.querySelector(".tk-token"));
  expect(seen()).not.toContain("No Packs are on sale right now.");
  await act(async () => refresh.resolve());
  await wait(() => !!button("Rip · $"));
});
function recoverySession(layout: string, stuck?: PublicSessionView["stuck"]) {
  const second = homePacks.packs.find((p) => p.code === "pokemon_50") as Pack;
  catalogue.push(second);
  const request = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url.startsWith("/api/checkout/pages")
      ? Response.json({
          id: "store",
          revision: 1,
          draft: {
            mint,
            title: "Frog",
            color: "#ffee33",
            layout,
            packs: [code, second.code],
            arranged: true,
            social: "",
          },
        })
      : request(url, init),
  );
  window.history.replaceState(null, "", `/tokens/${mint}?pack=${code}&session=${id}`);
  checkoutSecrets.keep(id, "secret");
  stored = {
    ...opened(),
    state: "paid",
    pack: { code, price: "25000000", signature: "4".repeat(88) },
    stuck,
  };
  balance = 100_000_000n;
  return second;
}
for (const layout of ["Default", "Showcase", "Gallery", "Compare"]) {
  it.each([false, true])(
    `${layout} holds a single paid receipt above filtered and empty lists (refunded %s)`,
    async (refunded) => {
      const second = recoverySession(
        layout,
        refunded
          ? { kind: "refunded", refund: "5".repeat(88) }
          : { kind: "not-opened", tryUntil: 1, refundBy: 2 },
      );
      await mount();
      await wait(() => seen().includes(refunded ? "vault refunded" : "paid for but could not"));
      const receipt = () => {
        const links = host.querySelectorAll(`a[href*="${refunded ? "555555555" : "444444444"}"]`);
        expect(links).toHaveLength(1);
        expect(links[0].closest("[data-choice],.gallery-sidebar,.showcase-focus,.tk-pack")).toBeNull();
        const block = host.querySelector(".shelf-recovery");
        expect(block?.textContent).toContain(pack?.name);
        expect(block?.textContent).toContain("$25");
        expect(block?.contains(links[0])).toBe(true);
      };
      receipt();
      await act(async () => host.querySelector<HTMLButtonElement>('[data-chip="pokemon"]')?.click());
      await act(async () => root?.render(<ToastedStore />));
      receipt();
      const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>("button.rip"));
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) {
        expect(b.textContent).toContain("$50");
        expect(b.disabled).toBe(!refunded);
      }
      expect(!!host.querySelector('[data-because="disabled"]')).toBe(!refunded);
      await act(async () => {
        catalogue = catalogue.filter((p) => p !== second);
        root?.client.setQueryData(["packs"], catalogue);
      });
      receipt();
      expect(host.querySelector(".rip")).toBeNull();
      await act(async () => {
        catalogue = [];
        root?.client.setQueryData(["packs"], []);
      });
      receipt();
      expect(paymentRequest).not.toHaveBeenCalled();
    },
  );
}
it("puts Gallery's payment block under the token header and above the Pack list, filtered or not", async () => {
  const second = recoverySession("Gallery", { kind: "not-opened", tryUntil: 1, refundBy: 2 });
  await mount();
  await wait(() => !!host.querySelector(".shelf-recovery"));
  const between = (list: string) => {
    const block = host.querySelector(".shelf-recovery");
    const header = host.querySelector(".tk-token");
    const packs = host.querySelector(list);
    expect(host.querySelectorAll(".shelf-recovery")).toHaveLength(1);
    expect(header?.compareDocumentPosition(block as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(block?.compareDocumentPosition(packs as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  };
  between(".gallery-grid");
  await act(async () => host.querySelector<HTMLButtonElement>('[data-chip="pokemon"]')?.click());
  await act(async () => {
    catalogue = catalogue.filter((p) => p !== second);
    root?.client.setQueryData(["packs"], catalogue);
  });
  await wait(() => !host.querySelector(".gallery-grid"));
  between(".tk-filters");
});
it.each(["Gallery", "Compare"])(
  "%s keeps Check Pack after four minutes without the paid Pack or catalogue",
  async (layout) => {
    recoverySession(layout);
    vi.useFakeTimers();
    try {
      await mount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(begin).toHaveBeenCalledOnce();
      catalogue = [];
      await act(async () => {
        root?.client.setQueryData(["packs"], []);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(241000);
      });
      expect(host.querySelector(".shelf-recovery")?.textContent).toContain("$25");
      expect(button("Check Pack")).toBeTruthy();
      const request = fetch;
      let reads = 0;
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (url === `/api/checkout/sessions/${id}`) reads++;
        return request(url, init);
      });
      await act(async () => button("Check Pack")?.click());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3500);
      });
      expect(reads).toBeGreaterThan(0);
      expect(button("Check Pack")).toBeUndefined();
      expect(paymentRequest).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  },
);
it("keeps the paid receipt when the catalogue cannot load", async () => {
  recoverySession("Default", { kind: "checking" });
  const request = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url === "/api/packs" ? Response.json({}, { status: 503 }) : request(url, init),
  );
  vi.useFakeTimers();
  try {
    await mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4500);
    });
    expect(button("Retry loading Packs")).toBeTruthy();
    expect(host.querySelector(".shelf-recovery")?.textContent).toContain("$25");
  } finally {
    vi.useRealTimers();
  }
});
it("shows a held paid session when the catalogue is empty on arrival", async () => {
  recoverySession("Default", { kind: "checking" });
  catalogue = [];
  await mount();
  await wait(() => !!host.querySelector(".shelf-recovery"));
  expect(host.querySelector(".shelf-recovery")?.textContent).toContain(pack?.name);
});
it("keeps keyboard focus on the same inactive Compare button after checkout refusal", async () => {
  catalogue.push(other);
  const request = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/checkout/pages"))
      return Response.json({
        id: "store",
        revision: 1,
        draft: {
          mint,
          title: "Frog",
          color: "#ffee33",
          layout: "Compare",
          packs: [code, other.code],
          arranged: true,
          social: "",
        },
      });
    if (url === "/api/checkout/sessions")
      return Response.json({ error: "You declined in your wallet." }, { status: 409 });
    return request(url, init);
  });
  await mount();
  const selector = '[data-choice="other_25"] .rip';
  await wait(() => !!host.querySelector(selector));
  const target = host.querySelector<HTMLButtonElement>(selector);
  if (!target) throw Error(selector);
  target.focus();
  await act(async () => target.click());
  await wait(() => !!document.body.textContent?.includes("You declined in your wallet."));
  expect(host.querySelector(selector)).toBe(target);
  expect(document.activeElement).toBe(target);
});
it("says a refused press's words once, as a toast, in a row of Packs", async () => {
  catalogue.push(other);
  const request = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/checkout/pages"))
      return Response.json({
        id: "store",
        revision: 1,
        draft: {
          mint,
          title: "Frog",
          color: "#ffee33",
          layout: "Compare",
          packs: [code, other.code],
          arranged: true,
          social: "",
        },
      });
    if (url === "/api/checkout/sessions")
      return Response.json({ error: "You declined in your wallet." }, { status: 409 });
    return request(url, init);
  });
  await mount();
  const selector = '[data-choice="other_25"] .rip';
  await wait(() => !!host.querySelector(selector));
  await act(async () => host.querySelector<HTMLButtonElement>(selector)?.click());
  const declined = "You declined in your wallet.";
  await wait(() => !!document.body.textContent?.includes(declined));
  expect(document.body.textContent?.split(declined)).toHaveLength(2);
  expect(host.textContent).not.toContain(declined);
});
