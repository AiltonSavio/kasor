// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App";
import type { RipStage } from "../src/lib/flow";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";
import { createRoot, type Root } from "./helpers/dataRoot";

const h = vi.hoisted(() => ({
  walletName: "Demo wallet",
  begin: vi.fn(),
  ripPack: vi.fn(),
  usdc: vi.fn(async () => 100_000_000n),
  pressRip: undefined as (() => void) | undefined,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/components/WalletContext", () => {
  const openConnect = () => undefined;
  const setStarterFor = () => undefined;
  const wallets = new Map<string, { address: string; name: string }>();
  return {
    useWallet: () => {
      const wallet = wallets.get(h.walletName) ?? {
        address: "Ana1111111111111111111111111111111111111111",
        name: h.walletName,
      };
      wallets.set(h.walletName, wallet);
      return { wallet, openConnect, fundedTick: 0, setStarterFor };
    },
  };
});
vi.mock("../src/components/GuideProvider", () => {
  const guide = { beforePurchase: async () => "go" };
  return { useGuide: () => guide };
});
vi.mock("../src/components/RipProvider", () => {
  const ripper = { begin: (...args: unknown[]) => h.begin(...args) };
  return { useRip: () => ripper };
});
vi.mock("../src/components/rip3d/Rip3D", () => ({ preloadRip3D: () => Promise.resolve() }));
vi.mock("../src/lib/packFace", async (original) => ({
  ...(await original<typeof import("../src/lib/packFace")>()),
  packFaceUrl: () => Promise.resolve(""),
}));
vi.mock("../src/lib/data/purchases", () => {
  const stable = { purchases: [], refresh: () => undefined };
  return { askOtherTabsToReadPurchases: () => undefined, usePurchases: () => stable };
});
vi.mock("../src/lib/chain", async (original) => ({
  ...(await original<typeof import("../src/lib/chain")>()),
  usdcBalance: h.usdc,
}));
vi.mock("../src/lib/claimRead", () => ({ readClaimBalance: async () => 0n }));
vi.mock("../src/lib/flow", async (original) => ({
  ...(await original<typeof import("../src/lib/flow")>()),
  ripPack: h.ripPack,
}));
vi.mock("../src/components/PackDetailScreen", () => ({
  PackDetailScreen: ({ pack, rip }: { pack?: unknown; rip: { onRip: (p: unknown) => void } }) => {
    h.pressRip = () => rip.onRip(pack);
    return <div className="detail" />;
  },
}));

const PACK = candidates(parseMachines(machines))[0];
let host: HTMLElement;
let root: Root;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  h.walletName = "Demo wallet";
  h.begin.mockReset();
  h.ripPack.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ packs: [PACK] }))),
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<App view="pack" initialPackCode={PACK.code} initialPacks={[PACK]} />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const paying = () => document.querySelector<HTMLDialogElement>('dialog[aria-label="Paying for your pack"]');
const modal = () => paying()?.textContent ?? "";
const press = () =>
  act(async () => {
    h.pressRip?.();
    await vi.advanceTimersByTimeAsync(300);
  });
const rejection = { reject: (_: Error) => {} };

function hold(drive: (onStage: (s: RipStage) => void) => Promise<unknown>) {
  let stage: (s: RipStage) => void = () => undefined;
  h.ripPack.mockImplementation(
    (_w: unknown, _p: unknown, onStage: (s: RipStage) => void) =>
      new Promise((resolve, reject) => {
        stage = onStage;
        rejection.reject = reject;
        void drive(onStage).then(resolve);
      }),
  );
  return (s: RipStage) => act(async () => stage(s));
}

describe("the pack payment comes before the rip screen", () => {
  it("pays behind a modal on the screen where Rip was pressed, then opens the rip screen with a pack that opens at once", async () => {
    const at = hold(() => new Promise(() => undefined));
    await press();
    await at("reserving");
    expect(modal()).toContain("Getting your pack ready");
    await at("paying");
    expect(modal()).toContain("Paying for your pack");
    expect(modal()).not.toContain("Approv");
    await at("confirming");
    expect(modal()).toContain("Confirming your payment");
    expect(h.begin).not.toHaveBeenCalled();
    h.begin.mockReturnValue({ setStage: vi.fn() });
    await at("opening");
    expect(h.begin).toHaveBeenCalledTimes(1);
    expect(h.begin.mock.calls[0][1]).toMatchObject({ stage: "opening" });
    expect(paying()?.open).toBeFalsy();
  });

  it("keeps the approval line for a wallet that prompts", async () => {
    h.walletName = "Phantom";
    await act(async () => root.render(<App view="pack" initialPackCode={PACK.code} initialPacks={[PACK]} />));
    const at = hold(() => new Promise(() => undefined));
    await press();
    await at("paying");
    expect(modal()).toContain("Approve in your wallet");
  });

  it("reports a failed payment in the modal and never opens the rip screen", async () => {
    hold(() => new Promise(() => undefined));
    await press();
    const balanceReads = h.usdc.mock.calls.length;
    await act(async () => rejection.reject(new Error("Your balance is too low.")));
    expect(modal()).toContain("Your balance is too low.");
    expect(h.begin).not.toHaveBeenCalled();
    // The seller, not this page, confirms a rip's payment: the rip itself reads the wallet's balance again.
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(h.usdc.mock.calls.length).toBe(balanceReads + 1);
  });
});
