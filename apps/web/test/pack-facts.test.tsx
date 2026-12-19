import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PackFacts } from "../src/components/PackFacts";
import { ShownOffers } from "../src/components/PageOffers";
import { WhatsInside } from "../src/components/WhatsInside";
import { candidates, formatPrice, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const all = candidates(parseMachines(machines));
const op2500 = all.find((p) => p.code === "eionepiece_2500");
if (!op2500) throw new Error("fixture");
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("a pack's facts line", () => {
  it("leads with the top pull, with thousands separators, and names no common pull, odds or sale amount", () => {
    const words = text(renderToStaticMarkup(<PackFacts pack={op2500} sellBack />));
    expect(op2500.tiers.find((t) => t.key === "epic")?.to).toBe(250_001);
    expect(words).toBe(`Top pull up to ${formatPrice(250_000)} · Sell any Card back instantly`);
    expect(words).not.toMatch(/%|common/i);
  });

  it("says a Card can be sold back only on a page that sells it back, for a Pack with a buyback", () => {
    const top = `Top pull up to ${formatPrice(250_000)}`;
    expect(text(renderToStaticMarkup(<PackFacts pack={op2500} />))).toBe(top);
    expect(text(renderToStaticMarkup(<PackFacts pack={{ ...op2500, buybackPct: 0 }} sellBack />))).toBe(top);
  });

  it("the rarest tier's tile ends at the same round top pull as the line", () => {
    const tiles = text(renderToStaticMarkup(<WhatsInside pack={op2500} />));
    expect(tiles).toContain(`to ${formatPrice(250_000)}`);
    expect(tiles).not.toContain(formatPrice(250_001));
  });

  it("has no (i) when every pull can be borrowed against", () => {
    expect(renderToStaticMarkup(<PackFacts pack={{ ...op2500, coreShare: 1 }} />)).not.toContain("info-btn");
  });

  it("keeps the (i) of a pack with pulls that cannot be borrowed against inside the last unbreakable run of words", () => {
    const html = renderToStaticMarkup(
      <ShownOffers offers={{ split: false, borrow: true, ripAgain: false }}>
        <PackFacts pack={{ ...op2500, coreShare: 0.98, coreShareFrom: "pulls" }} />
      </ShownOffers>,
    );
    expect(html).toMatch(/<span class="nowrap">Top pull[\s\S]*info-btn[\s\S]*<\/span><\/p>$/);
  });

  it("the token shelf and Pack detail share the facts line, and both say a Card sells back", () => {
    const tokens = new URL("../src/components/tokens/", import.meta.url);
    const src = readdirSync(tokens, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .map((file) => readFileSync(new URL(file, tokens), "utf8"))
      .join("\n");
    expect(src.match(/<PackFacts pack=\{pack\} sellBack \/>/g)).toHaveLength(2);
    expect(src).not.toContain('className="pack-facts"');
  });

  it("a page whose rip does not end at the sale promises none: a Pack Split seat, the Packs list that leads on to the token page", () => {
    for (const file of ["SplitPackScreen.tsx", "tokens/TokenPacksView.tsx"]) {
      const src = readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
      expect(src).toContain("<PackFacts pack={pack} />");
    }
  });
});

describe("prices read with thousands separators", () => {
  it("formats a pack price", () => {
    expect(formatPrice(2500)).toBe("$2,500");
    expect(formatPrice(25)).toBe("$25");
  });
});
