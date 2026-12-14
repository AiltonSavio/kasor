// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackFace } from "@/components/PackArt";
import { readableLogo } from "@/lib/packFace";
import { TOKEN_DISC, tokenPackArt } from "@/lib/tokenFace";
import { tokenSeal } from "@/lib/tokenMedallion";
import { createRoot, type Root } from "./helpers/dataRoot";

function Wrapper({ image, price = 25 }: { image?: string; price?: number }) {
  const seal = tokenSeal(image, "Bonk");
  return (
    <PackFace
      src="/pack.webp"
      price={price}
      category="One Piece"
      sealPath={seal.path}
      sealImage={seal.image}
      sealName={seal.name}
    />
  );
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
const face = () => host.querySelector(".pack-face");
const pouch = () => host.querySelector(".pack-face > img");
const words = () => [...host.querySelectorAll(".pack-face svg text")].map((t) => t.textContent);
const plainSeal = () => host.querySelector(".pack-face svg path[fill-rule]");

describe("a token's Pack", () => {
  for (const logo of ["square", "round", "transparent"]) {
    it(`sets the ${logo} logo in full colour, cut round, filling the Pouch's disc`, async () => {
      const src = `/dev/token-logos/${logo}.png`;
      await act(async () => root.render(<Wrapper image={src} />));
      expect(face()?.getAttribute("data-face")).toBe("token");
      const shown = images();
      expect(shown).toHaveLength(1);
      expect(shown[0]?.getAttribute("href")).toBe(src);
      expect(shown[0]?.getAttribute("clip-path")).toMatch(/^url\(#/);
      expect(Number(shown[0]?.getAttribute("width"))).toBe(2 * TOKEN_DISC.r);
      expect(Number(shown[0]?.getAttribute("x"))).toBe(TOKEN_DISC.cx - TOKEN_DISC.r);
      // No cut-out in the Pack's ink is drawn: the logo is the mark.
      expect(plainSeal()).toBeNull();
    });
  }

  it("wears the Pouch of its Pack type and price, and reads name, type, price", async () => {
    await act(async () => root.render(<Wrapper image="/dev/token-logos/round.png" price={250} />));
    expect(pouch()?.getAttribute("src")).toBe(tokenPackArt(250, "One Piece"));
    expect(pouch()?.getAttribute("srcset")).toContain("/packs/small/token/onepiece-250.webp 300w");
    expect(words()).toEqual(["BONK", "ONE PIECE", "$250 PACK"]);
  });

  it("falls back to the plain Pack when the logo cannot load, and tries again for a new logo", async () => {
    const src = "https://coin-images.coingecko.com/coins/images/1/large/frog.png?123";
    await act(async () => root.render(<Wrapper image={src} />));
    await act(async () => {
      images()[0]?.dispatchEvent(new Event("error"));
    });
    expect(face()?.getAttribute("data-face")).toBe("plain");
    expect(images()).toHaveLength(0);
    expect(plainSeal()?.getAttribute("d")).toBeTruthy();
    expect(pouch()?.getAttribute("src")).toBe("/pack.webp");
    expect(words()).toEqual(["ONE PIECE", "$25"]);
    await act(async () => root.render(<Wrapper image={`${src}4`} />));
    expect(images()[0]?.getAttribute("href")).toBe(`${src}4`);
  });

  it("falls back to the plain Pack when the token Pouch cannot load, as the opening scene does", async () => {
    await act(async () => root.render(<Wrapper image="/dev/token-logos/round.png" />));
    await act(async () => {
      pouch()?.dispatchEvent(new Event("error"));
    });
    expect(face()?.getAttribute("data-face")).toBe("plain");
    expect(pouch()?.getAttribute("src")).toBe("/pack.webp");
    expect(plainSeal()?.getAttribute("d")).toBeTruthy();
  });

  it("asks the opening scene's logo apart from the header's, so a cached header image cannot block its pixels", () => {
    const logo = "https://coin-images.coingecko.com/coins/images/1/large/frog.png?123";
    expect(readableLogo(logo)).toBe(`${logo}&kasor-seal=1`);
    expect(readableLogo("https://example.com/logo.png")).toBe("https://example.com/logo.png?kasor-seal=1");
    expect(readableLogo("/dev/token-logos/round.png")).toBe("/dev/token-logos/round.png");
  });

  it("keeps the plain Pack for a token with no logo", async () => {
    await act(async () => root.render(<Wrapper />));
    expect(face()?.getAttribute("data-face")).toBe("plain");
    expect(images()).toHaveLength(0);
    expect(plainSeal()?.getAttribute("d")).toBeTruthy();
    expect(pouch()?.getAttribute("src")).toBe("/pack.webp");
  });
});
