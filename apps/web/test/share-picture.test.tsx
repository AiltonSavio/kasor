import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type PictureFacts, SharePicture } from "@/components/SharePicture";
import { LAYOUTS, type Layout } from "@/lib/sharePicture";

const LOGO = "data:image/png;base64,TE9HTw==";
const ART = "data:image/png;base64,QVJU";
const wif: PictureFacts = {
  name: "dogwifhat",
  logo: LOGO,
  pack: { name: "One Piece Fair Wind", price: 50, art: ART },
};
const draw = (facts: PictureFacts, layout: Layout | "fallback" = "hero") =>
  renderToStaticMarkup(<SharePicture facts={facts} layout={layout} />);
const text = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");

describe("the link preview's picture", () => {
  it.each(LAYOUTS)("%s shows the token's logo and name and the Pack's art, name and price", (layout) => {
    const html = draw(wif, layout);
    expect(html).toContain(`src="${LOGO}"`);
    expect(html).toContain(`src="${ART}"`);
    expect(text(html)).toContain("dogwifhat");
    expect(text(html)).toContain("One Piece Fair Wind");
    expect(text(html)).toContain("$50");
  });

  it("is drawn three clearly different ways", () => {
    const drawn = new Set(LAYOUTS.map((layout) => draw(wif, layout)));
    expect(drawn.size).toBe(3);
  });

  it("has few elements: a name, a Pack line, no tagline", () => {
    for (const layout of LAYOUTS) expect(text(draw(wif, layout)).split("|").filter(Boolean)).toHaveLength(2);
  });

  it("is 1200 by 630, Kasor's ground, whatever the layout", () => {
    for (const layout of [...LAYOUTS, "fallback" as const]) {
      const html = draw(wif, layout);
      expect(html).toContain("width:1200px");
      expect(html).toContain("height:630px");
      expect(html).toContain("#07090c");
    }
  });

  it("draws a mark of its own where a logo could not be loaded, with the name still there", () => {
    const html = draw({ ...wif, logo: undefined });
    expect(html).not.toContain(LOGO);
    expect(text(html)).toContain("dogwifhat");
    expect(text(html)).toContain("|D|");
  });

  it("draws a plain panel where the Pack's art could not be loaded, with its name and price still there", () => {
    const html = draw({ ...wif, pack: { name: "One Piece Fair Wind", price: 50 } });
    expect(html).not.toContain(ART);
    expect(text(html)).toContain("$50");
  });

  it("is Kasor's own picture, with the Pack, for a token with no name and no logo", () => {
    const html = draw({ pack: wif.pack });
    expect(text(html)).toContain("Kasor");
    expect(text(html)).toContain("One Piece Fair Wind");
    expect(html).not.toContain(LOGO);
    expect(html).toContain(`src="${ART}"`);
  });

  it("is Kasor's own picture with no Pack either, for a token it could not read at all", () => {
    const html = draw({});
    expect(text(html)).toContain("Kasor");
    expect(text(html)).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,}/);
  });

  it("can be asked for the designed fallback for any token, to compare it", () => {
    const html = draw(wif, "fallback");
    expect(text(html)).toContain("Kasor");
    expect(text(html)).not.toContain("dogwifhat");
  });

  it("shortens a very long name instead of overflowing the picture", () => {
    const html = draw({ ...wif, name: "The Extremely Long Named Community Token Of Everyone" });
    expect(text(html)).toContain("…");
    expect(text(html)).not.toContain("Everyone");
  });
});
