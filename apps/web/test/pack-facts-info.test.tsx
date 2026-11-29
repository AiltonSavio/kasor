// Phone test 2026-11-26, defect 10: the $100 pack's facts line had no (i) while the $25 one had, because the (i) was drawn only
// for a pack with pulls that cannot be borrowed against. Every pack's facts line has one; the Core sentence joins it when it applies.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreNote } from "../src/components/CoreNote";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const pack = candidates(parseMachines(machines)).find((p) => p.code === "eipokemon_100");
if (!pack) throw new Error("fixture");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("every pack's facts line has its (i)", () => {
  it("a pack whose every pull can be borrowed against still has one, saying what the facts mean", () => {
    const html = renderToStaticMarkup(<CoreNote pack={{ ...pack, coreShare: 1 }} />);
    expect(html).toContain("info-btn");
    expect(text(html)).toMatch(/Common: \d+% of pulls, worth \$[\d.,]+ to \$[\d.,]+ each/);
    expect(text(html)).not.toMatch(/you can’t borrow against/);
  });
  it("one with pulls that cannot be borrowed against says so too", () => {
    const html = renderToStaticMarkup(
      <CoreNote pack={{ ...pack, coreShare: 0.98, coreShareFrom: "pulls" }} />,
    );
    expect(text(html)).toMatch(
      /About 1 in 50 pulls here is a compressed Card\. You can keep or sell them back, but not borrow against them/,
    );
  });
});
