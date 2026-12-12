// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "./helpers/dataRoot";

vi.mock("next/navigation", async (load) => ({
  ...(await load<typeof import("next/navigation")>()),
  usePathname: () => window.location.pathname,
}));
let wallet: { address: string } | undefined;
vi.mock("../src/lib/pm/settings", async (load) => ({
  ...(await load<typeof import("../src/lib/pm/settings")>()),
  builder: undefined,
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet, restoring: false, openConnect: vi.fn() }),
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
  wallet = undefined;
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
const renderScreen = () => act(async () => root.render(<PredictionsScreen />));
async function press(words: string) {
  await act(async () =>
    [...node.querySelectorAll<HTMLButtonElement>(".seg-c")]
      .find((b) => b.textContent?.startsWith(words))
      ?.click(),
  );
  // Next notifies usePathname subscribers after history.replaceState.
  await renderScreen();
}

describe("Predictions' Markets and Your positions", () => {
  it("switches in place under the title, and each view keeps its own address", async () => {
    await renderScreen();
    expect(node.querySelector("h1")?.textContent).toBe("Predictions");
    expect(node.textContent).toContain("the markets");
    await press("Positions");
    expect(node.textContent).toContain("Connect a wallet to see your positions.");
    expect(node.textContent).not.toContain("the markets");
    expect(window.location.pathname).toBe("/predictions/positions");
    await press("Markets");
    expect(node.textContent).toContain("the markets");
    expect(window.location.pathname).toBe("/predictions");
  });
  it("shows Markets when See the markets returns from empty positions with the screen still mounted", async () => {
    wallet = { address: "player" };
    await renderScreen();
    await press("Positions");
    expect(window.location.pathname).toBe("/predictions/positions");
    expect(node.textContent).toContain("No positions yet.");
    const link = node.querySelector<HTMLAnchorElement>(".mk-empty a");
    expect(link?.textContent).toBe("See the markets");
    expect(link?.getAttribute("href")).toBe("/predictions");
    window.history.pushState(null, "", link?.href);
    await renderScreen();
    expect(node.querySelector('.seg-c[aria-pressed="true"]')?.textContent).toBe("Markets");
    expect(node.textContent).toContain("the markets");
  });
  it("opens on the positions at their own address", async () => {
    window.history.replaceState(null, "", "/predictions/positions");
    await renderScreen();
    expect(node.querySelector('.seg-c[aria-pressed="true"]')?.textContent).toBe("Positions");
    expect(node.textContent).toContain("Connect a wallet to see your positions.");
  });
});
