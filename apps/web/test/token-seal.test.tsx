// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackFace } from "@/components/PackArt";
import { MEDALLION, tokenSeal } from "@/lib/tokenMedallion";
import { createRoot, type Root } from "./helpers/dataRoot";

function Wrapper({ image }: { image?: string }) {
  const seal = tokenSeal(image);
  return <PackFace src="/pack.webp" price={25} sealPath={seal.path} sealImage={seal.image} />;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const images = () => [...host.querySelectorAll(".pack-face svg image")];

describe("a token's mark on a Pack", () => {
  for (const logo of ["square", "round", "transparent"]) {
    it(`sets the ${logo} logo in full colour inside the foil medallion, filling the disc`, async () => {
      const src = `/dev/token-logos/${logo}.png`;
      await act(async () => root.render(<Wrapper image={src} />));
      const [well, ring] = [host.querySelector(".pack-face svg circle"), images()[1]];
      const shown = images()[0];
      expect(shown?.getAttribute("href")).toBe(src);
      // The logo is cut round and reaches under the ring's lip: no square corners, no gap.
      expect(shown?.getAttribute("clip-path")).toMatch(/^url\(#/);
      expect(Number(shown?.getAttribute("width"))).toBeCloseTo(2 * MEDALLION.logo);
      expect(MEDALLION.logo).toBeGreaterThan(MEDALLION.inner);
      // A transparent logo sits on the medallion's foil well, never on the bare Pack.
      expect(Number(well?.getAttribute("r"))).toBeCloseTo(MEDALLION.logo);
      // The ring covers the seal's whole 64-unit box, so the mark fills the disc at every size.
      expect(ring?.getAttribute("href")).toBe(MEDALLION.ring);
      expect([ring?.getAttribute("width"), ring?.getAttribute("height")]).toEqual(["64", "64"]);
      // No cut-out in the Pack's ink is drawn under it.
      expect(host.querySelector(".pack-face svg path")).toBeNull();
    });
  }

  it("falls back to the plain ink seal when the logo cannot load, and again for a new logo", async () => {
    const src = "https://coin-images.coingecko.com/coins/images/1/large/frog.png?123";
    await act(async () => root.render(<Wrapper image={src} />));
    await act(async () => {
      images()[0]?.dispatchEvent(new Event("error"));
    });
    expect(images()).toHaveLength(0);
    expect(host.querySelector(".pack-face svg path")?.getAttribute("d")).toBeTruthy();
    await act(async () => root.render(<Wrapper image={`${src}4`} />));
    expect(images()[0]?.getAttribute("href")).toBe(`${src}4`);
  });

  it("prints the plain seal for a token with no logo", async () => {
    await act(async () => root.render(<Wrapper />));
    expect(images()).toHaveLength(0);
    expect(host.querySelector(".pack-face svg path")?.getAttribute("d")).toBeTruthy();
  });
});
