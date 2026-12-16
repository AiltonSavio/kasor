// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackArt, PackFace } from "@/components/PackArt";
import { pouchArtUrl, TOKEN_DISC, TOKEN_RIM } from "@/lib/pouchFace";
import { readableLogo } from "@/lib/rip3d/cardImage";
import { SEAL_COLOURS, SEAL_EDGE, SEAL_K } from "@/lib/seal";
import { NEUTRAL_SEAL, tokenSeal } from "@/lib/tokenMedallion";
import { createRoot, type Root } from "./helpers/dataRoot";

function Wrapper({ image, price = 25 }: { image?: string; price?: number }) {
  const seal = tokenSeal({ image, symbol: "Bonk" });
  return <PackFace price={price} category="One Piece" {...seal} />;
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
    expect(pouch()?.getAttribute("src")).toBe(pouchArtUrl(250, "One Piece"));
    expect(pouch()?.getAttribute("srcset")).toContain("/packs/small/token/onepiece-250.webp 300w");
    expect(words()).toEqual(["BONK", "ONE PIECE", "$250 PACK"]);
  });

  it("keeps the Pouch and name when the logo cannot load, and tries again for a new logo", async () => {
    const src = "https://coin-images.coingecko.com/coins/images/1/large/frog.png?123";
    await act(async () => root.render(<Wrapper image={src} />));
    const art = pouch()?.getAttribute("src");
    expect(art).toBe("/packs/token/onepiece-25.webp");
    await act(async () => {
      images()[0]?.dispatchEvent(new Event("error"));
    });
    expect(images()).toHaveLength(0);
    expect(plainSeal()?.getAttribute("d")).toBe(NEUTRAL_SEAL);
    expect(pouch()?.getAttribute("src")).toBe(art);
    expect(words()).toEqual(["BONK", "ONE PIECE", "$25 PACK"]);
    await act(async () => root.render(<Wrapper image={`${src}4`} />));
    expect(images()[0]?.getAttribute("href")).toBe(`${src}4`);
  });

  it("shows the CSS ticket when the Pouch cannot load", async () => {
    await act(async () =>
      root.render(
        <PackArt
          pack={{ code: "test", name: "Test", category: { label: "One Piece" }, price: 25 }}
          accent="#fff"
          sealImage="/logo.png"
        />,
      ),
    );
    await act(async () => {
      pouch()?.dispatchEvent(new Event("error"));
    });
    expect(face()).toBeNull();
    expect(host.querySelector(".pack .pack-price")?.textContent).toBe("$25");
  });
  it("makes Kasor's scalloped seal the disc of a Pack with no token: brass edge, ink K, the rim on the edge", async () => {
    await act(async () => root.render(<PackFace price={25} />));
    expect(words()).toEqual(["KASOR", "MIXED", "$25 PACK"]);
    const [edge, k] = [...host.querySelectorAll(".pack-face svg g > path")];
    expect(edge?.getAttribute("d")).toBe(SEAL_EDGE);
    expect(edge?.getAttribute("fill")).toBe(SEAL_COLOURS.brass);
    expect(edge?.getAttribute("stroke")).toBe(TOKEN_RIM.colour);
    expect(k?.getAttribute("d")).toBe(SEAL_K);
    expect(k?.getAttribute("fill")).toBe(SEAL_COLOURS.ink);
    expect(host.querySelectorAll(".pack-face svg circle")).toHaveLength(0);
  });

  it("reads a remote logo through the app's own image route, as its host may refuse a canvas its pixels", () => {
    const logo = "https://assets.geckoterminal.com/c0b9v4orkkxk9qwoc628cgk4b8cj";
    expect(readableLogo(logo)).toBe(`/api/card-image?url=${encodeURIComponent(logo)}`);
    expect(readableLogo("/dev/token-logos/round.png")).toBe("/dev/token-logos/round.png");
    expect(readableLogo("data:image/webp;base64,AAAA")).toBe("data:image/webp;base64,AAAA");
  });

  it("prints the neutral seal for a token with no logo", async () => {
    await act(async () => root.render(<Wrapper />));
    expect(images()).toHaveLength(0);
    expect(plainSeal()?.getAttribute("d")).toBe(NEUTRAL_SEAL);
    expect(words()).toEqual(["BONK", "ONE PIECE", "$25 PACK"]);
    expect(pouch()?.getAttribute("src")).toBe(pouchArtUrl(25, "One Piece"));
  });
});

describe("a Pack whose Pouch cannot load", () => {
  const pack = (price: number) => ({
    code: `pokemon_${price}`,
    name: "Pokémon",
    price,
    category: { label: "Pokémon" },
  });

  it("shows the plain ticket for that Pack only: the next Pack chosen in its place wears its own Pouch", async () => {
    await act(async () => root.render(<PackArt pack={pack(25)} accent="#5fae84" />));
    await act(async () => {
      host.querySelector(".pack-face > img")?.dispatchEvent(new Event("error"));
    });
    expect(host.querySelector(".pack-face")).toBeNull();
    expect(host.querySelector(".pack .pack-price")?.textContent).toBe("$25");
    await act(async () => root.render(<PackArt pack={pack(50)} accent="#d9a441" />));
    expect(host.querySelector(".pack-face > img")?.getAttribute("src")).toBe("/packs/token/pokemon-50.webp");
    expect(host.querySelector(".pack")).toBeNull();
  });
});
