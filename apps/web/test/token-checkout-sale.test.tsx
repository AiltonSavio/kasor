// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TokenCheckout } from "@/components/tokens/TokenCheckout";
import { checkoutSecrets, checkoutSellFor } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import { NETWORKS } from "@/lib/config";
import { cardInfoRead } from "@/lib/data/cards";
import { soldRecord } from "@/lib/history";
import { createRoot, type Root } from "./helpers/dataRoot";

const id = "a".repeat(32);
const wallet = "D5NeN4JMo5V626KzVop1qZ66HQnCEGVCdt7rCvJ6AKzD";
const card = { address: "BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR", name: "Otter", imageUrl: null };
const payment = "4".repeat(88);
const pack = { code: "pokemon_25", price: "25000000", signature: payment };
const revealed: PublicSessionView = {
  id,
  wallet,
  card,
  pack,
  kind: "public",
  source: "direct",
  destination: null,
  packs: [pack.code],
  state: "revealed",
};
let session: PublicSessionView;
let owner: string | undefined;
let sends: number;
let connected: boolean;
let loseAcknowledgement: boolean;
const sign = vi.fn(async (bytes: Uint8Array) => bytes);

const ana = { name: "Ana", address: wallet, signTransaction: sign, isCurrent: () => connected };

vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams({ session: id }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/RipProvider", () => ({ useRip: () => ({}) }));
vi.mock("@/components/TokenPaySheet", () => ({ useTokenPay: () => ({}) }));
vi.mock("@/components/WalletContext", () => ({
  useWallet: () => ({ wallet: ana }),
}));
let ownershipDown = false;
vi.mock("@/lib/cardInfo", () => ({
  fetchCardInfo: async () => {
    if (ownershipDown) throw new TypeError("Failed to fetch");
    return { ...card, owner };
  },
}));
vi.mock("@/lib/chain", async (original) => ({
  ...(await original<typeof import("@/lib/chain")>()),
  usdcBalance: async () => 0n,
}));

let host: HTMLElement;
let root: Root | undefined;
const reload = async (mint = session.destination ?? NETWORKS.mainnet.usdcMint) => {
  await act(async () => {
    root?.unmount();
    root = createRoot(host);
    root.render(<TokenCheckout mint={mint} code={pack.code} />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
};
const sell = () =>
  [...host.querySelectorAll("button")].find((b) => b.textContent.includes("Sell") && !b.disabled);
const links = () => [...host.querySelectorAll("a")].map((a) => a.href);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.appendChild(host);
  checkoutSecrets.keep(id, "secret");
  session = revealed;
  owner = wallet;
  sends = 0;
  connected = true;
  loseAcknowledgement = false;
  ownershipDown = false;
  sign.mockClear();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("/deposit-token?"))
      return Response.json({
        quote: { symbol: "BONK", amount: "163400000000", decimals: 5, mint: session.destination },
      });
    if (url.startsWith("/api/tokens/") || url === "/api/packs") return Response.json({ packs: [] });
    if (url === `/api/checkout/sessions/${id}`) return Response.json({ session });
    if (url.endsWith("/bulk"))
      return Response.json({ results: [{ nftAddress: card.address, available: true, amount: "18700000" }] });
    if (url.endsWith("/buyback"))
      return Response.json({
        serializedTransaction: Buffer.from([1, ...Array(64).fill(7), 0, 1, 2]).toString("base64"),
        refundAmount: 18_700_000,
      });
    if (url.endsWith("/keep"))
      return Response.json({ code: "WRONG_SECRET", error: "Old secret" }, { status: 401 });
    if (url.endsWith("/sold")) {
      session = { ...revealed, salePending: JSON.parse(String(init?.body)).signature };
      if (loseAcknowledgement) throw new TypeError("Failed to fetch");
      return Response.json({ session }, { status: 202 });
    }
    if (url.endsWith("/submitTransaction")) {
      sends++;
      throw new TypeError("Failed to fetch");
    }
    return Response.json({});
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("recovers a lost send response through the same signature and records only the finalized proceeds", async () => {
  await reload();
  expect(sign).not.toHaveBeenCalled();
  expect(host.textContent).toContain("You keep the USDC.");
  expect(host.textContent).not.toContain("No swap into this token");
  expect(sell()).toBeDefined();
  await act(async () => {
    sell()?.click();
  });
  expect(sends).toBe(1);
  const signature = session.salePending;
  if (!signature) throw new Error("No pending sale");
  expect(sell()).toBeUndefined();
  await reload();
  expect(links()).toContain(`https://explorer.solana.com/tx/${signature}?cluster=devnet`);
  expect(soldRecord(localStorage, wallet, card.address)).toBeUndefined();
  session = { ...revealed, state: "sold", sale: { signature, amount: "18700001" } };
  await reload();
  expect(host.textContent).toContain("18.700001 USDC");
  expect(links()).toContain(`https://explorer.solana.com/tx/${payment}?cluster=devnet`);
  expect(links()).toContain(`https://explorer.solana.com/tx/${signature}?cluster=devnet`);
  expect(soldRecord(localStorage, wallet, card.address)).toMatchObject({ signature, refund: "18700001" });
  expect(sign).toHaveBeenCalledTimes(1);
  expect(sends).toBe(1);
});

it("explains an unsuccessful sale and waits for proof Ana still owns the Card before a retry", async () => {
  session = { ...revealed, salePending: "5".repeat(88) };
  await reload();
  session = revealed;
  owner = undefined;
  await reload();
  expect(sell()).toBeUndefined();
  expect(host.textContent).toContain("Checking Card ownership");
  owner = "Ben";
  await reload();
  expect(sell()).toBeUndefined();
  expect(host.textContent).toContain("no longer in this wallet");
  owner = wallet;
  await reload();
  expect(host.textContent).toContain("Sale failed");
  expect(host.textContent).toContain("still in your wallet");
  expect(sell()).toBeDefined();
  expect(sign).not.toHaveBeenCalled();
});

it("does not take ownership from before this visit when this visit cannot read it", async () => {
  ownershipDown = true;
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
    root.render(<TokenCheckout mint={NETWORKS.mainnet.usdcMint} code={pack.code} />);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  expect(sell()).toBeUndefined();
  expect(host.textContent).toContain("Checking Card ownership");
});

it("keeps the payment receipt and current Buyback Price after Keep without selling", async () => {
  session = { ...revealed, state: "kept" };
  await reload();
  expect(host.textContent).toContain("Buyback Price");
  expect(host.textContent).toContain("$18.70");
  expect(host.textContent).toContain("$25.00");
  expect(links()).toContain(`https://explorer.solana.com/tx/${payment}?cluster=devnet`);
  expect(sell()).toBeUndefined();
  expect(sign).not.toHaveBeenCalled();
});

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const withBonk = () => {
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) =>
    url === `/api/tokens/${BONK}/packs`
      ? Response.json({
          token: { mint: BONK, symbol: "BONK", name: "Bonk", decimals: 5 },
          packs: [],
          swapsLive: false,
          checkedAt: Date.now(),
        })
      : original(url, init),
  );
};
const buttonNamed = (start: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent.startsWith(start));

it("on devnet makes Sell for the token gold, with its amount and no word for the stand-in, and Sell for USDC quiet", async () => {
  session = { ...revealed, destination: BONK };
  withBonk();
  await reload();
  const gold = buttonNamed("Sell for BONK");
  expect(gold?.textContent).toBe("Sell for BONKabout 1,634,000 BONK");
  expect(gold?.className).toContain("primary");
  expect(buttonNamed("Sell for USDC")?.className).not.toContain("primary");
  expect(host.textContent).toContain("Selling is final. Devnet has no swaps: the sale pays USDC.");
  expect(sign).not.toHaveBeenCalled();
});

it("on devnet says the receipt's token delivery is simulated, never that it arrived", async () => {
  session = {
    ...revealed,
    destination: BONK,
    state: "sold",
    sale: { signature: "5".repeat(88), amount: "31000000" },
  };
  checkoutSellFor.keep(id, "token");
  withBonk();
  await reload();
  expect(host.textContent).toContain("About 1,634,000 BONK, simulated at CoinGecko's price");
  expect(host.textContent).toContain("Devnet has no swaps, so no BONK was delivered");
  expect(host.textContent).not.toMatch(/BONK (is )?in your wallet/);
});

it("names no simulated token on a devnet receipt after Sell for USDC", async () => {
  session = {
    ...revealed,
    destination: BONK,
    state: "sold",
    sale: { signature: "5".repeat(88), amount: "31000000" },
  };
  checkoutSellFor.keep(id, "usdc");
  withBonk();
  await reload();
  expect(host.textContent).not.toContain("simulated");
});

it("uses the saved destination on return and never suggests selling a finalized Card from another device", async () => {
  checkoutSecrets.forget(id);
  session = { ...revealed, state: "sold", sale: { signature: "5".repeat(88), amount: "18700000" } };
  await reload("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
  expect(host.textContent).not.toContain("sell the Card from Your Cards");
  expect(host.querySelector("a[href^='/?token=']")?.getAttribute("href")).toBe(
    `/?token=${NETWORKS.mainnet.usdcMint}&pack=pokemon_25`,
  );
  expect(host.textContent).not.toContain("Open another Pack");
});

it("replaces a lost signature acknowledgement with the outcome once the server resolves it", async () => {
  loseAcknowledgement = true;
  await reload();
  await act(async () => {
    sell()?.click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(sends).toBe(0);
  expect(host.textContent).toContain("Checking your sale");
  session = revealed;
  await act(async () => {
    await root?.client.refetchQueries({ type: "active" });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(host.textContent).toContain("Sale failed. The Card is still in your wallet.");
  expect(host.textContent).not.toContain("Failed to fetch");
  expect(sell()).toBeDefined();
});

it("does not register or send a sale if the wallet changes during approval", async () => {
  await reload();
  sign.mockImplementationOnce(async (bytes) => {
    connected = false;
    return bytes;
  });
  await act(async () => {
    sell()?.click();
  });
  expect(sign).toHaveBeenCalledTimes(1);
  expect(session.salePending).toBeUndefined();
  expect(sends).toBe(0);
});

it("allows wallet recovery on the first device after another device rotated its secret", async () => {
  await reload();
  const keep = [...host.querySelectorAll("button")].find(
    (b) => b.textContent.includes("Keep the Card") && !b.disabled,
  );
  expect(keep).toBeDefined();
  await act(async () => {
    keep?.click();
  });
  expect(host.textContent).toContain("Resume with wallet");
  expect(checkoutSecrets.of(id)).toBeUndefined();
});

it("distinguishes a missing Buyback Price from a disabled swap and still offers Keep", async () => {
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string) =>
    url.endsWith("/bulk")
      ? Response.json({ results: [{ nftAddress: card.address, available: false }] })
      : original(url),
  );
  await reload();
  expect(host.textContent).toContain("Sale unavailable");
  expect(sell()).toBeUndefined();
  expect(
    [...host.querySelectorAll("button")].some((b) => b.textContent.includes("Keep") && !b.disabled),
  ).toBe(true);
});

it("does not label a sale with an estimate for a different mint", async () => {
  session = { ...revealed, destination: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" };
  const original = fetch;
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("/deposit-token?")
      ? Response.json({
          quote: { mint: NETWORKS.mainnet.usdcMint, symbol: "OTHER", amount: "47000000", decimals: 6 },
        })
      : original(url),
  );
  await reload();
  expect(host.textContent).not.toContain("OTHER");
  expect(sell()).toBeDefined();
});
