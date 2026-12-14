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
  Rip3D: ({ pouchArt }: { pouchArt: string }) => <div data-stage={pouchArt} />,
}));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
it("shows only the real rip stage with the published pouch", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(<TryRip pack={home.packs[0] as Pack} face="/published.webp" color="#ffffff" />),
    );
    await act(async () => container.querySelector("button")?.click());
    const stage = container.querySelector("dialog[open]");
    expect(stage?.querySelector("[data-stage]")?.getAttribute("data-stage")).toBe("/published.webp");
    expect(stage?.textContent).toBe("");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
it.each(["devnet", "mainnet"])(
  "renders the published layout and art, keeping Split and payment settings under the public network rules on %s",
  async (network) => {
    config.network = network;
    const { StudioPage } = await import("@/components/tokens/MintStore");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { withData } = await import("./helpers/dataRoot");
    const { NETWORK } = await import("@/lib/config");
    const pack = home.packs[0] as Pack;
    const draft = {
      mint: "mint",
      title: "Old",
      intro: "",
      social: "",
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
          token={{ mint: "mint", name: "M", symbol: "M" }}
          page={{ id: "page", revision: 2, draft }}
          packs={[pack]}
          face="/published.webp"
        />,
      ),
    );
    expect(html).toContain('data-layout="Gallery"');
    expect(html).toContain("/published.webp");
    expect(html).toContain(NETWORK === "devnet" ? "Pack Split" : "Suggested payment");
  },
);
