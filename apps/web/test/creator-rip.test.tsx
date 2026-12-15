// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TryRip } from "@/app/token-pack/preview/TryRip";
import type { Pack } from "@/lib/packs";
import home from "./fixtures/home/packs.json";

const config = vi.hoisted(() => ({ network: "devnet" }));
vi.mock("@/lib/config", async (original) => ({
  ...(await original<typeof import("@/lib/config")>()),
  get NETWORK() {
    return config.network;
  },
}));
vi.mock("@/components/rip3d/Rip3D", () => ({
  Rip3D: ({ sealImage, sealName }: { sealImage: string; sealName: string }) => (
    <div data-name={sealName} data-stage={sealImage} />
  ),
}));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
it("shows only the real rip stage with the published pouch", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <TryRip
          pack={home.packs[0] as Pack}
          seal={{ sealImage: "/published.webp", sealName: "Bonk" }}
          color="#ffffff"
        />,
      ),
    );
    await act(async () => container.querySelector("button")?.click());
    const stage = container.querySelector("dialog[open]");
    expect(stage?.querySelector("[data-stage]")?.getAttribute("data-stage")).toBe("/published.webp");
    expect(stage?.querySelector("[data-stage]")?.getAttribute("data-name")).toBe("Bonk");
    expect(stage?.textContent).toBe("");
  } finally {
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
