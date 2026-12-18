// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TokensScreen } from "@/components/tokens/TokenScreens";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { claimedTokensRead } from "@/lib/data/tokenPacks";
import { heldTokensRead } from "@/lib/data/tokenVerdicts";
import { MY_TOKENS, mintPath, TOKENS } from "@/lib/routes";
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
  [...host.querySelectorAll('fieldset[aria-label="Show"] button')].map(
    (b) => `${b.textContent}:${b.getAttribute("aria-pressed")}`,
  );

afterEach(() => {
  vi.clearAllMocks();
  state.wallet = undefined;
  document.body.replaceChildren();
});

it("shows every token by default, with the choice of My tokens kept in the address", async () => {
  const screen = open("sort=volume");
  await screen.draw();
  expect(pressed(screen.host)).toEqual(["All tokens:true", "My tokens:false"]);
  expect(screen.host.querySelector(".tk-claimed-table")).toBeTruthy();
  await act(async () =>
    screen.host.querySelectorAll<HTMLButtonElement>('[aria-label="Show"] button')[1].click(),
  );
  expect(state.replace).toHaveBeenCalledWith(MY_TOKENS, { scroll: false });
});

it("asks for a wallet under My tokens, and connecting asks for no signature", async () => {
  const screen = open("show=mine");
  await screen.draw();
  expect(pressed(screen.host)).toEqual(["All tokens:false", "My tokens:true"]);
  expect(screen.host.querySelector(".tk-claimed-table")).toBeNull();
  expect(screen.host.querySelector('fieldset[aria-label="Order"]')).toBeNull();
  expect(screen.host.textContent).toContain("Connect a wallet to see the tokens you hold.");
  await act(async () => screen.host.querySelector<HTMLButtonElement>(".tk-claimed-away button")?.click());
  expect(state.connect).toHaveBeenCalledOnce();
});

it("lists the connected wallet's tokens without asking it to sign, and goes back to every token", async () => {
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
  expect(screen.host.querySelector(`a[href="${mintPath(WIF)}"]`)?.textContent).toContain("$1,240.15 held");
  expect(signMessage).not.toHaveBeenCalled();
  await act(async () =>
    screen.host.querySelectorAll<HTMLButtonElement>('[aria-label="Show"] button')[0].click(),
  );
  expect(state.replace).toHaveBeenCalledWith(TOKENS, { scroll: false });
});
