import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreNote } from "../src/components/CoreNote";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const pack = candidates(parseMachines(machines)).find((p) => p.code === "eipokemon_100");
if (!pack) throw new Error("fixture");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the pack's facts line", () => {
  it("has no (i) when every pull can be borrowed against", () => {
    expect(renderToStaticMarkup(<CoreNote pack={{ ...pack, coreShare: 1 }} />)).toBe("");
  });
  it("has one when some pulls cannot be borrowed against, saying only that", () => {
    const html = renderToStaticMarkup(
      <CoreNote pack={{ ...pack, coreShare: 0.98, coreShareFrom: "pulls" }} />,
    );
    expect(html).toContain("info-btn");
    expect(text(html).trim()).toMatch(
      /^About 1 in 50 pulls here is a Card you can keep or sell back, but not borrow against\.$/,
    );
  });
});
