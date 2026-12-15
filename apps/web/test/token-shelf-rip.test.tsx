// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MintStore } from "@/components/tokens/MintStore";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import type { Pack } from "@/lib/packs";
import { NEUTRAL_SEAL } from "@/lib/tokenMedallion";
import type { AppWallet } from "@/lib/wallet/types";
import homePacks from "./fixtures/home/packs.json";
import { BEN_REPORT } from "./fixtures/token-pay";
import { createRoot, type Root } from "./helpers/dataRoot";

const pack = (homePacks.packs as Pack[]).find((p) => p.code === "eionepiece_25");
if (!pack) throw new Error("The home fixture needs the One Piece $25 Pack");
const { code } = pack;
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
let eligibility: { state: "available" | "limited" | "unavailable"; reason: string };
/** What the server says about swaps: devnet has none, so a short wallet gets no token sheet. */
let swapsLive: boolean;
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
const tokenSheet = vi.fn();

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
vi.mock("@/components/TokenPaySheet", async (original) => {
  const real = await original<typeof import("@/components/TokenPaySheet")>();
  return {
    ...real,
    useTokenPay: (options: Parameters<typeof real.useTokenPay>[0]) => ({
      ...real.useTokenPay(options),
      show: (...args: unknown[]) =>
        tokenSheet((options as { checkout?: { onlyMint?: string } }).checkout?.onlyMint, ...args),
    }),
  };
});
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
  swapsOn: () => true,
}));
vi.mock("@/lib/flow", async (original) => ({
  ...(await original<typeof import("@/lib/flow")>()),
  ripPack: async (payer: AppWallet) => {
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
  expect(check(), host.textContent ?? "").toBe(true);
};
const click = async (words: string) => {
  await wait(() => !!button(words));
  await act(async () => button(words)?.click());
};

let host: HTMLElement;
let root: Root | undefined;
const mount = async () => {
  root = createRoot(host);
  await act(async () => root?.render(<MintStore mint={mint} />));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  window.history.replaceState(null, "", `/?token=${mint}&pack=${code}`);
  wallet = ben;
  balance = 40_000_000n;
  balanceRead = Promise.resolve();
  eligibility = { state: "available", reason: "" };
  swapsLive = true;
  reportReads = 0;
  stored = undefined;
  opens = [];
  unexpected = [];
  ripped = () => new Promise(() => {});
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/packs") return Response.json({ packs: [pack] });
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
        swapsLive,
        packs: [{ ...pack, franchise: pack.category.label, eligibility }],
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

it("opens Connect from Rip without a wallet and stays on the token page", async () => {
  wallet = undefined;
  await mount();
  await click("Rip · $");
  expect(openConnect).toHaveBeenCalledOnce();
  expect(host.querySelector("a.rip")).toBeNull();
  expect(opens).toEqual([]);
  expect(router.push).not.toHaveBeenCalled();
  expect(window.location.pathname).toBe("/");
});

it("opens one checkout on the first Rip, keeps the path and reuses it after a failed payment", async () => {
  ripped = async () => {
    throw new Error("Pack payment failed.");
  };
  await mount();
  await wait(() => !!host.querySelector(".selected .pack-face svg image"));
  expect(host.querySelector(".selected .pack-face svg image")?.getAttribute("href")).toBe(LOGO);
  await click("Rip · $");
  await wait(() => host.textContent.includes("Pack payment failed."));
  expect(opens).toEqual([{ wallet: ben.address, destination: mint, source: "direct" }]);
  expect(window.location.pathname).toBe("/");
  expect(new URLSearchParams(window.location.search).get("session")).toBe(id);
  expect(new URLSearchParams(window.location.search).get("pack")).toBe(code);
  // The opening scene draws the same Pack: the token's logo and ticker, the plain seal if the logo cannot be drawn.
  expect(begin).toHaveBeenCalledWith(
    expect.objectContaining({ code }),
    expect.objectContaining({ sealImage: LOGO, sealPath: NEUTRAL_SEAL, sealName: "BONK" }),
  );
  expect(sign).toHaveBeenCalledOnce();
  await click("Rip · $");
  await wait(() => sign.mock.calls.length === 2);
  expect(opens).toHaveLength(1);
  expect(router.push).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});

it("opens the token sheet limited to this token when short of USDC with swaps live", async () => {
  balance = 10_000_000n;
  await mount();
  await click("Rip · $");
  await wait(() => tokenSheet.mock.calls.length === 1);
  expect(tokenSheet.mock.calls[0]?.[0]).toBe(mint);
  expect(opens).toHaveLength(1);
  expect(sign).not.toHaveBeenCalled();
  expect(begin).not.toHaveBeenCalled();
});

it("says why an unavailable Pack can't be ripped, before asking for a wallet", async () => {
  wallet = undefined;
  eligibility = { state: "unavailable", reason: "Swap quote expired." };
  await mount();
  await click("Rip · $");
  await wait(() => host.textContent.includes("Swap quote expired."));
  expect(openConnect).not.toHaveBeenCalled();
  expect(opens).toEqual([]);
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
  expect(window.location.search).toBe(`?token=${mint}&pack=${code}`);
});

it("resumes a revealed checkout from the address on its Card's screen", async () => {
  const card = { address: "Card1111111111111111111111111111111111111111", name: "Otter", imageUrl: null };
  window.history.replaceState(null, "", `/?token=${mint}&pack=${code}&session=${id}`);
  checkoutSecrets.keep(id, "secret");
  stored = { ...opened(), state: "revealed", card, pack: { code, price: "25000000", signature: null } };
  await mount();
  await wait(() => router.replace.mock.calls.length > 0);
  expect(router.replace).toHaveBeenCalledWith(`/cards/${card.address}?session=${id}`);
});

it.each([
  ["paid", { state: "paid", pack: { code, price: "25000000", signature: null } }, "opening"],
  ["confirming", { confirming: { code } }, "confirming"],
])(
  "waits on the token page for a %s checkout in the address, then lands on its Card",
  async (_, change, stage) => {
    const card = { address: "Card1111111111111111111111111111111111111111", name: "Otter", imageUrl: null };
    window.history.replaceState(null, "", `/?token=${mint}&pack=${code}&session=${id}`);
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
  window.history.replaceState(null, "", `/?token=${mint}&pack=${code}&session=${id}`);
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

it.each([
  ["kept", "kept"],
  ["sold", "sold"],
])("sends a %s checkout in the address to its Card's receipt", async (_, state) => {
  const card = { address: "Card1111111111111111111111111111111111111111", name: "Otter", imageUrl: null };
  window.history.replaceState(null, "", `/?token=${mint}&pack=${code}&session=${id}`);
  checkoutSecrets.keep(id, "secret");
  stored = {
    ...opened(),
    state,
    card,
    sale: { signature: "Sale1", amount: "31000000" },
  } as PublicSessionView;
  await mount();
  await wait(() => router.replace.mock.calls.length > 0);
  expect(router.replace).toHaveBeenCalledWith(`/cards/${card.address}?session=${id}`);
});

it.each([
  ["kept", () => ({ ...opened(), state: "kept" }), true],
  [
    "for another wallet",
    () => ({ ...opened(), wallet: "Other111111111111111111111111111111111111111" }),
    true,
  ],
  ["without this device's secret", opened, false],
])(
  "lets go of a checkout in the address that is %s and opens a fresh one on Rip",
  async (_, session, secret) => {
    window.history.replaceState(null, "", `/?token=${mint}&pack=${code}&session=${id}`);
    if (secret) checkoutSecrets.keep(id, "secret");
    stored = session() as PublicSessionView;
    await mount();
    await wait(() => !window.location.search.includes("session="));
    expect(window.location.search).toBe(`?token=${mint}&pack=${code}`);
    await click("Rip · $");
    await wait(() => opens.length === 1);
    expect(router.replace).not.toHaveBeenCalled();
  },
);

it("holds a Rip tapped while the token's Pack check loads, then runs it once the check is in", async () => {
  const original = fetch;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === `/api/tokens/${mint}/packs`) await held;
    return original(url, init);
  });
  await mount();
  await click("Rip · $");
  await wait(() => host.querySelector("button.rip")?.getAttribute("aria-busy") === "true");
  expect(opens).toEqual([]);
  release();
  await wait(() => opens.length === 1);
  await wait(() => sign.mock.calls.length === 1);
});

it("stays on the shelf with the refusal while a declined payment's reservation is still being cancelled", async () => {
  ripped = async () => {
    stored = { ...opened(), confirming: { code } };
    throw new Error("You declined in your wallet.");
  };
  await mount();
  await click("Rip · $");
  await wait(() => host.textContent.includes("You declined in your wallet."));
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
  await wait(() => host.textContent.includes(STILL_OPENING));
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
  await wait(() => tokenSheet.mock.calls.length === 1);
  expect(sign).not.toHaveBeenCalled();
});

it("says beside Rip when a large pull can't be swapped into the token", async () => {
  eligibility = { state: "limited", reason: "A pull that sells for over $500 can't be swapped into BONK." };
  await mount();
  await wait(() => host.textContent.includes("can't be swapped into BONK"));
});

it("reads the shortfall on Rip when short of USDC with no swaps, and starts nothing", async () => {
  swapsLive = false;
  balance = 10_000_000n;
  await mount();
  const short = () =>
    [...host.querySelectorAll<HTMLButtonElement>("button.rip")].find((b) => b.textContent.includes("more"));
  await wait(() => !!short());
  expect(short()?.textContent).toBe(`Need $${pack.price - 10} more`);
  expect(short()?.disabled).toBe(true);
  expect(host.textContent).toContain("Your balance is $10.");
  await act(async () => short()?.click());
  expect(opens).toEqual([]);
  expect(begin).not.toHaveBeenCalled();
  expect(tokenSheet).not.toHaveBeenCalled();
});

it("asks the server again when Rip meets a refusal, and rips once the refusal has cleared", async () => {
  eligibility = { state: "unavailable", reason: "Kasor can't read the Packs' stock right now." };
  await mount();
  await wait(() => reportReads === 1);
  eligibility = { state: "available", reason: "" };
  await click("Rip · $");
  await wait(() => opens.length === 1);
  expect(host.textContent).not.toContain("can't read the Packs' stock");
});

it("shows a refusal that remains after asking again, without asking a third time", async () => {
  eligibility = { state: "unavailable", reason: "Kasor can't read the Packs' stock right now." };
  await mount();
  await wait(() => reportReads === 1);
  await click("Rip · $");
  await wait(() => host.textContent.includes("can't read the Packs' stock"));
  expect(reportReads).toBe(2);
  expect(opens).toEqual([]);
});

it("reads an unread balance again on Rip, says so while it stays unread, and opens nothing until it is read", async () => {
  balanceRead = Promise.reject(new Error("RPC down"));
  balanceRead.catch(() => undefined);
  await mount();
  await click("Rip · $");
  await wait(() => host.textContent.includes("can't read your USDC balance"));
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
