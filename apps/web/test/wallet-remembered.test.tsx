// @vitest-environment happy-dom
import type { Address } from "@solana/kit";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWallet, WalletProvider } from "../src/components/WalletContext";
import { headerHintScript, WALLET_ADDRESS_KEY } from "../src/lib/walletHint";

const wallets = vi.hoisted(() => ({
  dev: (): Promise<unknown> => Promise.resolve(undefined),
  hasDemo: (): boolean => true,
  demo: (): Promise<unknown> => Promise.resolve(undefined),
  browser: (_name: string): Promise<unknown> => Promise.resolve(undefined),
}));
vi.mock("../src/lib/wallet/standard", () => ({
  reconnectStandardWallet: (name: string) => wallets.browser(name),
}));
vi.mock("../src/lib/wallet/dev", () => ({ DEV_WALLET_ENABLED: true, connectDevWallet: () => wallets.dev() }));
vi.mock("../src/lib/wallet/demo", () => ({
  hasDemoWallet: () => wallets.hasDemo(),
  openDemoWallet: () => wallets.demo(),
}));

const ADDRESS = "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP" as Address;
let host: HTMLElement;
let root: Root;
let seen: ReturnType<typeof useWallet>;

function Grab() {
  seen = useWallet();
  return null;
}

async function load(kind: "demo" | "dev" | "standard:Phantom") {
  localStorage.setItem("kasor:wallet", kind);
  localStorage.setItem(WALLET_ADDRESS_KEY, ADDRESS);
  if (kind === "demo") localStorage.setItem("kasor:demo-wallet", "[1,2,3]");
  await act(async () =>
    root.render(
      <WalletProvider>
        <Grab />
      </WalletProvider>,
    ),
  );
  await vi.waitFor(() => expect(seen.restoring).toBe(false));
}

function nextFirstPaint() {
  delete document.documentElement.dataset.wallet;
  new Function(headerHintScript({ demo: true, dev: true }))();
  return document.documentElement.dataset.wallet;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("a remembered wallet that does not come back", () => {
  it.each([
    [
      "the dev wallet's server refuses",
      "dev",
      () => (wallets.dev = () => Promise.reject(new Error("no server"))),
    ],
    ["the server has no dev wallet", "dev", () => (wallets.dev = () => Promise.resolve(undefined))],
    [
      "the demo wallet cannot be opened",
      "demo",
      () => (wallets.demo = () => Promise.reject(new Error("bad key"))),
    ],
    ["the demo wallet's key is gone", "demo", () => (wallets.hasDemo = () => false)],
    [
      "the browser wallet is gone or no longer trusts the site",
      "standard:Phantom",
      () => (wallets.browser = () => Promise.resolve(undefined)),
    ],
  ] as const)(
    "%s: the wallet and its address are forgotten, so the next load draws Connect wallet at once",
    async (_, kind, arrange) => {
      wallets.hasDemo = () => true;
      arrange();
      await load(kind);
      expect(seen.wallet).toBeUndefined();
      expect(localStorage.getItem("kasor:wallet")).toBeNull();
      expect(localStorage.getItem(WALLET_ADDRESS_KEY)).toBeNull();
      expect(nextFirstPaint()).toBe("none");
    },
  );
});

describe("a remembered wallet that comes back", () => {
  it.each([
    ["dev", () => (wallets.dev = () => Promise.resolve({ name: "Dev wallet", address: ADDRESS }))],
    ["demo", () => (wallets.demo = () => Promise.resolve({ name: "Demo wallet", address: ADDRESS }))],
    [
      "standard:Phantom",
      () =>
        (wallets.browser = (name) =>
          name === "Phantom" ? Promise.resolve({ name, address: ADDRESS }) : Promise.resolve(undefined)),
    ],
  ] as const)(
    "the %s wallet stays remembered with its address, so the next load draws it at once",
    async (kind, arrange) => {
      wallets.hasDemo = () => true;
      arrange();
      localStorage.setItem(WALLET_ADDRESS_KEY, "an older address");
      await load(kind);
      expect(seen.wallet?.address).toBe(ADDRESS);
      expect(localStorage.getItem("kasor:wallet")).toBe(kind);
      expect(localStorage.getItem(WALLET_ADDRESS_KEY)).toBe(ADDRESS);
      expect(nextFirstPaint()).toBe("back");
    },
  );
});

describe("a wallet chosen or let go while the app is open", () => {
  const mount = () =>
    act(async () =>
      root.render(
        <WalletProvider>
          <Grab />
        </WalletProvider>,
      ),
    );
  const sign = async (t: Uint8Array) => t;

  it("the demo wallet is remembered with its address, and forgotten with it on disconnect", async () => {
    await mount();
    await act(async () =>
      seen.chooseWallet({ name: "Demo wallet", address: ADDRESS, signTransaction: sign }),
    );
    expect(localStorage.getItem("kasor:wallet")).toBe("demo");
    expect(localStorage.getItem(WALLET_ADDRESS_KEY)).toBe(ADDRESS);
    await act(async () => seen.chooseWallet(undefined));
    expect(localStorage.getItem("kasor:wallet")).toBeNull();
    expect(localStorage.getItem(WALLET_ADDRESS_KEY)).toBeNull();
  });

  it("a wallet chosen while the remembered one is still being asked is kept when the late answer comes", async () => {
    let answer: (w: unknown) => void = () => undefined;
    wallets.browser = () => new Promise((resolve) => (answer = resolve));
    localStorage.setItem("kasor:wallet", "standard:Phantom");
    await mount();
    await act(async () =>
      seen.chooseWallet({ name: "Demo wallet", address: ADDRESS, signTransaction: sign }),
    );
    await act(async () => answer(undefined));
    expect(seen.restoring).toBe(false);
    expect(seen.wallet?.name).toBe("Demo wallet");
    expect(localStorage.getItem("kasor:wallet")).toBe("demo");
    expect(localStorage.getItem(WALLET_ADDRESS_KEY)).toBe(ADDRESS);
  });

  it("a browser wallet that does not answer in time stays remembered for the next load", async () => {
    wallets.browser = () => Promise.resolve("unanswered");
    localStorage.setItem("kasor:wallet", "standard:Phantom");
    localStorage.setItem(WALLET_ADDRESS_KEY, ADDRESS);
    await mount();
    await vi.waitFor(() => expect(seen.restoring).toBe(false));
    expect(seen.wallet).toBeUndefined();
    expect(localStorage.getItem("kasor:wallet")).toBe("standard:Phantom");
  });

  it("a browser wallet is remembered by its name with its address, and forgotten on disconnect", async () => {
    await mount();
    await act(async () => seen.chooseWallet({ name: "Phantom", address: ADDRESS, signTransaction: sign }));
    expect(localStorage.getItem("kasor:wallet")).toBe("standard:Phantom");
    expect(localStorage.getItem(WALLET_ADDRESS_KEY)).toBe(ADDRESS);
    expect(nextFirstPaint()).toBe("back");
    await act(async () => seen.chooseWallet(undefined));
    expect(localStorage.getItem("kasor:wallet")).toBeNull();
    expect(localStorage.getItem(WALLET_ADDRESS_KEY)).toBeNull();
    expect(nextFirstPaint()).toBe("none");
  });
});

it("clears stored bets on load and keeps trades and Loan references", async () => {
  const bets = [
    "kasor:pm-devnet:card:7",
    "kasor:pm-mainnet:card:9",
    "kasor:prediction:card:8",
    "kasor:world-sim:owner",
  ];
  const keep = ["kasor:simulated-trade:card:7", "kasor:last-loan:card", "unrelated"];
  for (const key of [...bets, ...keep]) localStorage.setItem(key, "data");
  await load("dev");
  for (const key of bets) expect(localStorage.getItem(key)).toBeNull();
  for (const key of keep) expect(localStorage.getItem(key)).toBe("data");
});
