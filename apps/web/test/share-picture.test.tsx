import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type PictureFacts, SharePicture } from "@/components/SharePicture";

const LOGO = "data:image/png;base64,TE9HTw==";
const ART = "data:image/png;base64,QVJU";
const wif: PictureFacts = {
  name: "dogwifhat",
  logo: LOGO,
  pack: { name: "One Piece Fair Wind", price: 50, art: ART },
};
const draw = (facts: PictureFacts, fallback = false) =>
  renderToStaticMarkup(<SharePicture facts={facts} fallback={fallback} />);
const text = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
const sizeOf = (html: string, words: string) =>
  Number(new RegExp(`font-size:(\\d+)px[^>]*>${words}<`).exec(html)?.[1]);

describe("the link preview's picture", () => {
  it("shows the token's logo and name and the Pack's art, name and price", () => {
    const html = draw(wif);
    expect(html).toContain(`src="${LOGO}"`);
    expect(html).toContain(`src="${ART}"`);
    expect(text(html)).toContain("dogwifhat");
    expect(text(html)).toContain("One Piece Fair Wind · $50");
  });

  it("has few elements: a name, a Pack line, no tagline", () => {
    expect(text(draw(wif)).split("|").filter(Boolean)).toHaveLength(2);
  });

  it("is 1200 by 630, Kasor's ground", () => {
    for (const html of [draw(wif), draw(wif, true)]) {
      expect(html).toContain("width:1200px");
      expect(html).toContain("height:630px");
      expect(html).toContain("#07090c");
    }
  });

  it("puts the logo very large on the left and tilts the Pouch on the right, filling the height", () => {
    const html = draw(wif);
    expect(html).toContain("width:360px;height:360px");
    expect(html).toContain("rotate(8deg)");
    expect(html).toMatch(/height:560px/);
  });

  it("never breaks the Pack line between its name and its price", () => {
    const long = draw({ ...wif, pack: { name: "One Piece Fair Wind Of The Grand Line", price: 250 } });
    expect(long).toContain("white-space:nowrap");
    // Too long for one line at a readable size: the price stands on a planned second line, whole.
    expect(text(long)).toContain("|$250|");
    const short = draw(wif);
    expect(text(short)).toContain("One Piece Fair Wind · $50");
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

  it("is the same picture with Kasor's mark and no address for a token with no name and no logo", () => {
    const html = draw({ pack: wif.pack });
    expect(text(html)).toContain("Kasor");
    expect(text(html)).toContain("One Piece Fair Wind · $50");
    expect(html).toContain("<svg");
    expect(html).toContain("width:360px;height:360px");
    expect(html).toContain("rotate(8deg)");
    expect(html).not.toContain(LOGO);
    expect(html).toContain(`src="${ART}"`);
  });

  it("is Kasor's own picture with no Pack either, for a token it could not read at all", () => {
    const html = draw({});
    expect(text(html)).toContain("Kasor");
    expect(text(html)).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,}/);
  });

  it("can be asked for the fallback for any token, to compare it", () => {
    const html = draw(wif, true);
    expect(text(html)).toContain("Kasor");
    expect(text(html)).not.toContain("dogwifhat");
  });

  it("shows a 24-character name whole, set small enough to fit the column, and cuts a longer one", () => {
    const name = "Extremely Long Token Nam"; // 24 characters
    expect(name).toHaveLength(24);
    const html = draw({ ...wif, name });
    expect(text(html)).toContain(name);
    const nameSize = sizeOf(html, name);
    expect(nameSize).toBeGreaterThanOrEqual(40);
    expect(name.length * 0.55 * nameSize).toBeLessThanOrEqual(560);
    const longer = draw({ ...wif, name: "The Extremely Long Named Community Token Of Everyone" });
    expect(text(longer)).toContain("…");
    expect(text(longer)).not.toContain("Everyone");
  });
});
