import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PackFacts } from "../src/components/PackFacts";
import { ShownOffers } from "../src/components/PageOffers";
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
    expect(op2500.tiers.find((t) => t.key === "epic")?.to).toBe(250_001);
    expect(words).toContain(`Top pull up to Top pull ${formatPrice(250_000)}`);
    expect(words).toMatch(/\$1,250 to \$2,500/);
    expect(words).not.toMatch(/Epic \d/);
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
    expect(html).toMatch(
      /<span class="nowrap"><span class="facts-long">Top pull[\s\S]*info-btn[\s\S]*<\/span><\/p>$/,
    );
  });

  it("the token shelf and Pack detail share the facts line", () => {
    const src = readFileSync(new URL("../src/components/tokens/MintStore.tsx", import.meta.url), "utf8");
    expect(src.match(/<PackFacts pack=\{pack\} \/>/g)).toHaveLength(2);
    expect(src).not.toContain('className="pack-facts"');
  });
});

describe("prices read with thousands separators", () => {
  it("formats a pack price", () => {
    expect(formatPrice(2500)).toBe("$2,500");
    expect(formatPrice(25)).toBe("$25");
  });
});
