// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { TryRip } from "@/app/token-pack/preview/TryRip";
import { tokenTickerRead } from "@/lib/data/tokenTicker";
import type { Pack } from "@/lib/packs";
import home from "./fixtures/home/packs.json";
import { createRoot } from "./helpers/dataRoot";

const config = vi.hoisted(() => ({ network: "devnet" }));
vi.mock("@/lib/config", async (original) => ({
  ...(await original<typeof import("@/lib/config")>()),
  get NETWORK() {
    return config.network;
  },
}));
vi.mock("@/components/TickerRing", () => ({ TickerRing: () => null }));
const sceneCode = vi.hoisted(() => ({ wait: Promise.resolve() as Promise<unknown>, asked: 0 }));
vi.mock("@/lib/packFace", () => ({ packFaceUrl: async () => "/face.webp" }));
vi.mock("@/components/rip3d/Rip3D", () => ({
  preloadRip3D: () => {
    sceneCode.asked++;
    return sceneCode.wait;
  },
  Rip3D: (props: React.ComponentProps<typeof import("@/components/rip3d/Rip3D").Rip3D>) => (
    <button
      type="button"
      data-name={props.sealName}
      data-stage={props.sealImage}
      data-phase={props.stage}
      data-ready={!!props.getSlabRect() && !!props.card?.imageUrl}
      data-details={JSON.stringify(props.card?.details)}
      data-tape={props.getRibbon?.()?.text}
      onClick={() => {
        props.onHandOver();
        props.onDone();
      }}
    />
  ),
}));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
it("passes the published pouch, three reveal details and a priced ribbon getter to the real rip stage", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  root.client.setQueryData(tokenTickerRead("mint").queryKey, {
    mint: "mint",
    name: "Bonk",
    symbol: "BONK",
    priceUsd: 0.000019,
  });
  const loaded = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(300);
  const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  try {
    await act(async () =>
      root.render(
        <TryRip
          pack={home.packs[0] as Pack}
          seal={{ sealImage: "/published.webp", sealName: "Bonk" }}
          mint="mint"
        />,
      ),
    );
    await act(async () => container.querySelector("button")?.click());
    const stage = container.querySelector("dialog[open]");
    const img = stage?.querySelector(".card-page-slab[data-card] img.slab");
    expect(img).toBeTruthy();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    const scene = stage?.querySelector<HTMLButtonElement>("[data-stage]");
    expect(scene?.dataset.phase).toBe("delivered");
    expect(scene?.dataset.tape).toBe("BONK $0.000019");
    expect(JSON.parse(scene?.dataset.details ?? "null")).toEqual([
      { label: "Year", value: "1999" },
      { label: "Condition", value: "BGS 7.5" },
      { label: "Rarity", value: "Rare", tier: "rare" },
    ]);
    expect(scene?.dataset.ready).toBe("true");
    expect(stage?.querySelector("[data-stage]")?.getAttribute("data-stage")).toBe("/published.webp");
    expect(stage?.querySelector("[data-stage]")?.getAttribute("data-name")).toBe("Bonk");
    expect(stage?.textContent).toBe("");
    await act(async () => scene?.click());
    expect(container.querySelector("dialog[open]")).toBeNull();
    expect(container.textContent).toBe("Try the rip");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    loaded.mockRestore();
    complete.mockRestore();
  }
});
// A delivered Card whose scene is not up within the burst's time hands over and closes: right for a real rip, whose
// scene loads while the pack is paid for. The sample has no payment, so it loads the scene before it opens.
it("opens the sample only once the scene's code has loaded, with the button busy meanwhile", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let loaded = () => {};
  sceneCode.wait = new Promise<void>((resolve) => {
    loaded = resolve;
  });
  sceneCode.asked = 0;
  try {
    await act(async () =>
      root.render(<TryRip pack={home.packs[0] as Pack} seal={{ sealName: "Bonk" }} mint="mint" />),
    );
    const button = container.querySelector("button");
    await act(async () => button?.click());
    expect(sceneCode.asked).toBe(1);
    expect(button?.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelector("dialog[open]")).toBeNull();
    expect(container.querySelector("[data-phase]")).toBeNull();
    await act(async () => loaded());
    expect(container.querySelector("dialog[open] [data-phase]")).not.toBeNull();
    expect(button?.getAttribute("aria-busy")).toBeNull();
  } finally {
    sceneCode.wait = Promise.resolve();
    await act(async () => root.unmount());
    container.remove();
  }
});

it.each(["devnet", "mainnet"])("shows token links and ignores legacy controls on %s", async (network) => {
  config.network = network;
  const { StudioPage } = await import("@/components/tokens/MintStore");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { withData } = await import("./helpers/dataRoot");

  const pack = home.packs[0] as Pack;
  const draft = {
    mint: "mint",
    title: "Old",
    intro: "",
    social: "https://site.test https://x.com/project https://t.me/project",
    color: "#112233",
    ground: "#ffffff",
    logo: "",
    wrapper: "",
    background: "",
    finish: "Poster" as const,
    layout: "Gallery" as const,
    prefer: "mint",
    actions: { split: true, borrow: false, ripAgain: false },
    packs: [pack.code],
  };
  const html = renderToStaticMarkup(
    withData(
      <StudioPage
        token={{ mint: "mint", name: "M", symbol: "M", image: "/token.webp" }}
        page={{ id: "page", revision: 2, draft }}
        packs={[pack]}
      />,
    ),
  );
  expect(html).not.toMatch(
    /Unofficial community Pack|data-layout="Gallery"|>Old<|Pack Split|Suggested payment|Rip again|Borrow/,
  );
  expect(html).toContain("/token.webp");
  for (const link of ["Site", "X", "Telegram"]) expect(html).toContain(`aria-label="${link}"`);
});
