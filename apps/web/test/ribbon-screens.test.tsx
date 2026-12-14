// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RipProvider, useRip } from "../src/components/RipProvider";
import type { Rip3DProps } from "../src/components/rip3d/Rip3D";
import { TickerRing } from "../src/components/TickerRing";
import type { Pack } from "../src/lib/packs";
import { createRoot, type Root } from "./helpers/dataRoot";

const seen: Rip3DProps[] = [];
vi.mock("../src/components/rip3d/Rip3D", () => ({
  Rip3D: (p: Rip3DProps) => {
    seen.push(p);
    return <div className="rip3d" />;
  },
}));

const PUNCH = "PuNch1111111111111111111111111111111111pump";
const FROM_PUNCH = "7ZixAQiqezZ88PPvMk8ngFEpXppoUe8AphTKpmCaFy21";
const OLD_CARD = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
const FOR_USDC = "8xAnA1111111111111111111111111111111111111";
const PACK = { code: "pokemon_25", name: "Pokémon Pack", category: { label: "Pokémon" }, price: 25 } as Pack;

const answers: Record<string, unknown> = {
  [`/api/tokens/${PUNCH}/ticker`]: {
    mint: PUNCH,
    name: "Punch",
    symbol: "PUNCH",
    priceUsd: 0.003293,
    change24h: 2.44,
  },
  [`/api/checkout/cards/${FROM_PUNCH}`]: {
    origin: { card: FROM_PUNCH, session: "s1", token: PUNCH, page: null },
  },
  [`/api/checkout/cards/${OLD_CARD}`]: { origin: null },
  [`/api/checkout/cards/${FOR_USDC}`]: { origin: { card: FOR_USDC, session: "s2", token: null, page: null } },
};
let asked: string[];

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  seen.length = 0;
  asked = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    const body = answers[url];
    return body ? Response.json(body) : new Response("{}", { status: 404 });
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));

let rips: ReturnType<typeof useRip>;
function Grab() {
  rips = useRip();
  return null;
}

describe("the ribbon in the opening scene", () => {
  // The scene is two lazy modules; compiling them on first use can take longer than a wait for the ribbon allows.
  beforeAll(() => import("../src/components/RipOverlay"));
  const ribbonOfRip = async (token?: string) => {
    await act(async () =>
      root.render(
        <RipProvider>
          <Grab />
        </RipProvider>,
      ),
    );
    let rip!: ReturnType<typeof rips.begin>;
    await act(async () => {
      rip = rips.begin(PACK, { walletName: "Seeker", destination: token });
    });
    // The scene opens once the payment is confirmed; it reads its ribbon each frame, so wait until it has one.
    await act(async () => rip.setStage("opening"));
    await vi.waitFor(() => expect(seen.at(-1)?.getRibbon?.()).toBeDefined());
    return seen.at(-1)?.getRibbon?.();
  };

  it("carries the token Ana rips for: its ticker, price and day's change", async () => {
    expect(await ribbonOfRip(PUNCH)).toMatchObject({ text: "PUNCH $0.003293 +2.4%" });
  });

  it("carries Kasor's wordmark when the Pack is not ripped for a token, and asks for no price", async () => {
    expect(await ribbonOfRip()).toMatchObject({ text: "Kasor", mark: "kasor" });
    expect(asked).toEqual([]);
  });
});

describe("the ribbon round a Card on its stage", () => {
  const ring = async (card: string) => {
    await act(async () => root.render(<TickerRing from={{ card }} />));
    await settle();
    return host.querySelector<HTMLElement>(".ring")?.dataset ?? {};
  };

  it("carries the token the Card was bought through", async () => {
    expect(await ring(FROM_PUNCH)).toMatchObject({ ribbon: "token", ticker: "PUNCH $0.003293 +2.4%" });
  });

  it("carries Kasor's wordmark for a Card from Kasor's own Packs, one bought for USDC, or when that cannot be read", async () => {
    expect(await ring(OLD_CARD)).toMatchObject({ ribbon: "kasor", ticker: "Kasor" });
    expect(await ring(FOR_USDC)).toMatchObject({ ribbon: "kasor", ticker: "Kasor" });
    expect(asked.some((u) => u.includes("/ticker"))).toBe(false);
    expect(await ring("UnknownCard111111111111111111111111")).toMatchObject({ ribbon: "kasor" });
  });

  it("names no BTC, ETH or SOL price on any ribbon", async () => {
    for (const card of [FROM_PUNCH, OLD_CARD]) expect((await ring(card)).ticker).not.toMatch(/BTC|ETH|SOL/);
  });
});
