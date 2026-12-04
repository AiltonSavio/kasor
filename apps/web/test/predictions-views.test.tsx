// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: undefined, restoring: false, openConnect: vi.fn() }),
}));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));
vi.mock("../src/components/PredictionsBoard", async (load) => ({
  ...(await load<typeof import("../src/components/PredictionsBoard")>()),
  MarketFeed: () => <p>the markets</p>,
}));

const { PredictionsScreen } = await import("../src/components/PredictionsScreen");

let node: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "/predictions");
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.unstubAllGlobals();
});
const press = (words: string) =>
  act(async () =>
    [...node.querySelectorAll<HTMLButtonElement>(".seg-c")]
      .find((b) => b.textContent?.startsWith(words))
      ?.click(),
  );

describe("Predictions' Markets and Your positions", () => {
  it("switches in place under the title, and each view keeps its own address", async () => {
    await act(async () => root.render(<PredictionsScreen />));
    expect(node.querySelector("h1")?.textContent).toBe("Predictions");
    expect(node.textContent).toContain("the markets");
    await press("Your positions");
    expect(node.textContent).toContain("Connect a wallet to see your positions.");
    expect(node.textContent).not.toContain("the markets");
    expect(window.location.pathname).toBe("/predictions/positions");
    await press("Markets");
    expect(node.textContent).toContain("the markets");
    expect(window.location.pathname).toBe("/predictions");
  });
  it("opens on the positions at their own address", async () => {
    await act(async () => root.render(<PredictionsScreen view="positions" />));
    expect(node.querySelector('.seg-c[aria-pressed="true"]')?.textContent).toBe("Your positions");
    expect(node.textContent).toContain("Connect a wallet to see your positions.");
  });
});
