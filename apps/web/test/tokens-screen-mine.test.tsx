// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TokensScreen } from "@/components/tokens/TokenScreens";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { heldTokensRead } from "@/lib/data/myTokens";
import { claimedTokensRead } from "@/lib/data/tokenPacks";
import { MY_TOKENS, mintPath, tokensPath } from "@/lib/routes";
import { createRoot } from "./helpers/dataRoot";

const ANA = "6YydC5X7HdL6rSEZ4SXD8cj3qTHL2QNtR51mYXRoSXdA";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const state = vi.hoisted(() => ({
  query: "",
  replace: vi.fn(),
  wallet: undefined as undefined | { address: string; signMessage: () => never },
  connect: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: state.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock("@/components/WalletContext", () => ({
  useWallet: () => ({ wallet: state.wallet, restoring: false, openConnect: state.connect }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));

const TOKEN = {
  mint: WIF,
  name: "dogwifhat",
  symbol: "WIF",
  claimed: true,
  packs: 4,
  recentPacks: 4,
  volume: "100000000",
};

function open(query: string) {
  state.query = query;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.client.setQueryData(claimedTokensRead().queryKey, [TOKEN]);
  return { host, root, draw: () => act(async () => root.render(<TokensScreen />)) };
}
const pressed = (host: Element) =>
  [...host.querySelectorAll('fieldset[aria-label="Order"] button')].map(
    (b) => `${b.textContent}:${b.getAttribute("aria-pressed")}`,
  );

afterEach(() => {
  vi.clearAllMocks();
  state.wallet = undefined;
  document.body.replaceChildren();
});

const press = (host: Element, label: string) =>
  act(async () =>
    [...host.querySelectorAll<HTMLButtonElement>('fieldset[aria-label="Order"] button')]
      .find((b) => b.textContent === label)
      ?.click(),
  );

it("keeps Hot 7d, New and Volume and adds Mine, whose choice goes in the address", async () => {
  const screen = open("sort=volume");
  await screen.draw();
  expect(pressed(screen.host)).toEqual(["Hot 7d:false", "New:false", "Volume:true", "Mine:false"]);
  expect(screen.host.querySelector(".tk-claimed-table")).toBeTruthy();
  await press(screen.host, "Mine");
  expect(state.replace).toHaveBeenCalledWith(MY_TOKENS, { scroll: false });
});

it("asks for a wallet under Mine, and connecting asks for no signature", async () => {
  const screen = open("show=mine");
  await screen.draw();
  expect(pressed(screen.host)).toEqual(["Hot 7d:false", "New:false", "Volume:false", "Mine:true"]);
  expect(screen.host.querySelector(".tk-claimed-table")).toBeNull();
  expect(screen.host.textContent).toContain("Connect a wallet to see the tokens you hold.");
  await act(async () => screen.host.querySelector<HTMLButtonElement>(".tk-claimed-away button")?.click());
  expect(state.connect).toHaveBeenCalledOnce();
});

it("lists the connected wallet's tokens without asking it to sign, and an order goes back to every token", async () => {
  const signMessage = vi.fn(() => {
    throw new Error("asked to sign");
  });
  state.wallet = { address: ANA, signMessage };
  const screen = open("show=mine");
  screen.root.client.setQueryData(heldTokensRead(ANA, navigator.language || "en-US").queryKey, {
    wallet: ANA,
    notRead: 0,
    attribution: ATTRIBUTION,
    tokens: [
      {
        chain: "Solana",
        mint: WIF,
        name: "dogwifhat",
        symbol: "WIF",
        liquidityUsd: 1,
        listed: true,
        supported: true,
        valueUsd: 1240.15,
        value: "$1,240.15",
      },
    ],
  });
  await screen.draw();
  expect(screen.host.querySelector(`a[href="${mintPath(WIF)}"]`)?.textContent).toContain("$1,240.15held");
  expect(signMessage).not.toHaveBeenCalled();
  await press(screen.host, "Volume");
  expect(state.replace).toHaveBeenCalledWith(tokensPath("volume", 1), { scroll: false });
});
