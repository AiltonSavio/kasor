// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import Preview from "@/app/token-pack/preview/page";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { creatorHoldingsRead } from "@/lib/data/tokenVerdicts";
import { createRoot } from "./helpers/dataRoot";

const state = vi.hoisted(() => ({
  wallet: undefined as undefined | { address: string },
  request: vi.fn(),
  connect: vi.fn(),
}));
vi.mock("@/components/WalletContext", () => ({
  useWallet: () => ({ wallet: state.wallet, openConnect: state.connect }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/app/token-pack/preview/Editor", () => ({
  Draft: ({ approved, mint }: { approved: boolean; mint: string }) => (
    <p>
      {mint} {approved ? "Publish" : "Save draft"}
    </p>
  ),
}));
vi.mock("@/lib/data/packs", () => ({
  usePackList: () => ({
    packs: [
      { price: 25, code: "pokemon_25", name: "Pokémon Meadow", category: { label: "Pokémon" } },
      { code: "onepiece_50", price: 50, name: "One Piece Fair Wind", category: { label: "One Piece" } },
    ],
  }),
}));
vi.mock("@/lib/data/community", async (original) => ({
  accessWords: (await original<typeof import("@/lib/data/community")>()).accessWords,
  usePublicPage: (mint: string) => ({
    data: mint === frog ? { draft: { title: "Frog", logo: "/custom.webp", packs: ["onepiece_50"] } } : null,
  }),
  checkAccess: state.request,
  checkedDesign: () => undefined,
  cachedAccess: () => undefined,
  signsForAccess: () => true,
}));
const ben = "9xBen222222222222222222222222222222222222222";
const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const frog = "FRoG8fUkDbWexEaZ2bSL7r6yUaC2h3o3HzKvQ2kXxQ2k";
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const host = document.createElement("div");
const root = createRoot(host);
afterEach(async () => {
  await act(async () => root.unmount());
});
it("gates entry, verifies only the selected mint, ignores a late approval and forgets the studio on disconnect", async () => {
  await act(async () => root.render(<Preview />));
  expect(host.querySelector("h1")?.textContent).toBe("Design your token’s page");
  expect(host.querySelector(".creator-intro")?.textContent).toContain("Give your community");
  expect(host.querySelector(".creator-stage .pack-face")).toBeTruthy();
  expect(host.querySelector(".creator-side")?.textContent).toBe(
    "Connect the wallet that created your token.Connect wallet",
  );
  expect(host.querySelector("form,.studio-grid")).toBeNull();
  expect(state.connect).not.toHaveBeenCalled();
  await act(async () => host.querySelector("button")?.click());
  expect(state.connect).toHaveBeenCalledOnce();
  state.wallet = { address: ben };
  root.client.setQueryData(creatorHoldingsRead(ben, navigator.language || "en-US").queryKey, {
    tokens: [
      { mint: bonk, name: "Bonk", image: "/bonk.png", symbol: "BONK", valueUsd: 2, value: "$2" },
      { mint: frog, name: "Frog", symbol: "FROG", valueUsd: 1, value: "$1" },
    ],
    wallet: ben,
    attribution: ATTRIBUTION,
  });
  await act(async () => root.render(<Preview />));
  expect(state.request).not.toHaveBeenCalled();
  const stage = () => host.querySelector(".creator-stage");
  expect(stage()?.innerHTML).toContain("mixed-5000.webp");
  expect(stage()?.textContent).toContain("KASOR");
  const field = host.querySelector("input");
  if (!field) throw new Error("Missing search field");
  const type = async (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await type("fro");
  expect(host.querySelectorAll(".creator-list button")).toHaveLength(1);
  expect(stage()?.textContent).toContain("KASOR");
  await type("");
  expect(state.request).not.toHaveBeenCalled();
  const late = Promise.withResolvers<string>();
  state.request.mockReturnValueOnce(late.promise).mockResolvedValueOnce("failed").mockResolvedValueOnce({
    reason: "not-controller",
    words: "Only the token's pump.fun creator GpTX…WAc4 can set up its page.",
  });
  const rows = host.querySelectorAll<HTMLButtonElement>(".creator-list button");
  await act(async () => rows[0].click());
  expect(stage()?.innerHTML).toContain("pokemon-25.webp");
  expect(stage()?.innerHTML).toContain("/bonk.png");
  expect(stage()?.textContent).toContain("BONK");
  expect(state.request).toHaveBeenCalledWith(root.client, state.wallet, bonk, false);
  expect(host.querySelector<HTMLButtonElement>("[type=submit]")?.disabled).toBe(true);
  const list = rows[1].parentElement;
  if (!list) throw new Error("Missing token list");
  Object.defineProperty(list, "clientHeight", { value: 200 });
  Object.defineProperties(rows[1], { offsetTop: { value: 650 }, offsetHeight: { value: 70 } });
  await act(async () => rows[1].click());
  expect(stage()?.textContent).toContain("$50");
  expect(stage()?.innerHTML).toContain("/custom.webp");
  expect(stage()?.textContent).toContain("FROG");
  expect(list.scrollTop).toBe(520);
  await act(async () => late.resolve("approved"));
  expect(rows[1].textContent).toContain("Couldn't check access");
  await act(async () => host.querySelector<HTMLButtonElement>(".creator-retry")?.click());
  expect(rows[1].textContent).toContain("Only the token's pump.fun creator GpTX…WAc4 can set up its page.");
  await act(async () => {
    host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(host.textContent).toContain("Design page");
  state.request.mockResolvedValue("approved");
  await act(async () => rows[0].click());
  expect(host.querySelector<HTMLButtonElement>("[type=submit]")?.disabled).toBe(false);
  await act(async () => {
    host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(host.textContent).toBe(`${bonk} Publish`);
  state.wallet = undefined;
  await act(async () => root.render(<Preview />));
  expect(host.querySelector("h1")?.textContent).toBe("Design your token’s page");
  expect(host.querySelector(".creator-intro")?.textContent).toContain("Give your community");
  expect(host.querySelector(".creator-stage .pack-face")).toBeTruthy();
  expect(host.querySelector(".creator-side")?.textContent).toBe(
    "Connect the wallet that created your token.Connect wallet",
  );
  expect(host.querySelector("form,.studio-grid")).toBeNull();
});
