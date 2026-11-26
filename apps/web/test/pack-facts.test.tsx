// One facts line for the main page and a pack's own page (Ailton, 2026-11-26): the common range and the top pull, which differ
// from pack to pack, instead of "Epic 1%", which is the same on nearly every machine (CC publishes 75/20/4/1). The odds stay on
// the (i), What's inside and the tier tiles; the (i) stays on the line with the last word.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PackFacts } from "../src/components/PackFacts";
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
  it("names the common range and the top pull, with thousands separators, and no Epic odds", () => {
    const words = text(renderToStaticMarkup(<PackFacts pack={op2500} />));
    // CC's epic range ends at 250,001 for this pack: an open top stated as a round ceiling plus one
    expect(op2500.tiers.find((t) => t.key === "epic")?.to).toBe(250_001);
    // a wide screen reads "Top pull up to $250,000", a phone "Top pull $250,000" (both spans are in the markup; CSS shows one)
    expect(words).toContain(`Top pull up to Top pull ${formatPrice(250_000)}`);
    expect(words).toMatch(/\$1,250 to \$2,500/);
    expect(words).not.toMatch(/Epic \d/);
  });

  it("keeps its (i) inside the last unbreakable run of words", () => {
    const html = renderToStaticMarkup(<PackFacts pack={op2500} />);
    expect(html).toMatch(
      /<span class="nowrap"><span class="facts-long">Top pull[\s\S]*info-btn[\s\S]*<\/span><\/p>$/,
    );
  });

  it("is the one line both screens use", () => {
    for (const file of ["PackScreen.tsx", "PackDetailScreen.tsx"]) {
      const src = readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
      expect(src).toContain("<PackFacts pack={pack} />");
      expect(src).not.toContain('className="pack-facts"');
    }
  });
});

describe("prices read with thousands separators", () => {
  it("formats a pack price", () => {
    expect(formatPrice(2500)).toBe("$2,500");
    expect(formatPrice(25)).toBe("$25");
  });
});
