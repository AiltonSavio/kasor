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
vi.mock("@/lib/data/community", () => ({ checkAccess: state.request, cachedAccess: () => undefined }));
const ben = "6n46Vf9rTn3D5JgqPkQx1sWm8KzH4dLyCuE7bA2Rq5r8";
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
  expect(host.textContent).toBe("Connect wallet");
  expect(state.connect).toHaveBeenCalledOnce();
  await act(async () => host.querySelector("button")?.click());
  expect(state.connect).toHaveBeenCalledTimes(2);
  state.wallet = { address: ben };
  root.client.setQueryData(creatorHoldingsRead(ben, navigator.language || "en-US").queryKey, {
    tokens: [
      { mint: bonk, name: "Bonk", symbol: "BONK", valueUsd: 2, value: "$2" },
      { mint: frog, name: "Frog", symbol: "FROG", valueUsd: 1, value: "$1" },
    ],
    wallet: ben,
    attribution: ATTRIBUTION,
  });
  await act(async () => root.render(<Preview />));
  expect(state.request).not.toHaveBeenCalled();
  const late = Promise.withResolvers<string>();
  state.request
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce("failed")
    .mockResolvedValueOnce("denied");
  const rows = host.querySelectorAll<HTMLButtonElement>(".creator-list button");
  await act(async () => rows[0].click());
  expect(state.request).toHaveBeenCalledWith(root.client, state.wallet, bonk, false);
  expect(host.querySelector<HTMLButtonElement>("[type=submit]")?.disabled).toBe(true);
  await act(async () => rows[1].click());
  await act(async () => late.resolve("approved"));
  expect(rows[1].textContent).toContain("Couldn't check access");
  await act(async () => host.querySelector<HTMLButtonElement>(".creator-retry")?.click());
  expect(rows[1].textContent).toContain("Preview only");
  await act(async () => {
    host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(host.textContent).toBe(`${frog} Save draft`);
  state.wallet = undefined;
  await act(async () => root.render(<Preview />));
  expect(host.textContent).toBe("Connect wallet");
});
