import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreNote } from "../src/components/CoreNote";
import { coreVerdict } from "../src/lib/coreShare";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const base = candidates(parseMachines(machines))[0];
if (!base) throw new Error("fixture");
const note = (share: number | undefined) =>
  renderToStaticMarkup(<CoreNote pack={{ ...base, coreShare: share }} />);
const SENTENCE = "you can’t borrow against";

describe("the pack screen's line about Cards that cannot be borrowed against", () => {
  it("says 1 in N from the share", () => {
    expect(note(0.96)).toContain(
      "Based on the sample, about 1 in 25 pulls may yield a Card you can’t borrow against.",
    );
    expect(note(0.9)).toContain("about 1 in 10 pulls");
  });
  it("says nothing of it at 100% or when the share is not known (the (i) itself stays)", () => {
    expect(note(1)).not.toContain(SENTENCE);
    expect(note(undefined)).not.toContain(SENTENCE);
    expect(note(1)).toContain("info-btn");
  });

  it("warns about an observed unsupported pull without assigning it a frequency", () => {
    const html = renderToStaticMarkup(<CoreNote pack={{ ...base, unsupportedObserved: true }} />);
    expect(html).toContain("This pack has included Cards you can’t borrow against.");
    expect(html).not.toContain("1 in");
  });

  it("is gone for a pack whose pulls are all Core or pNFT, and stays for a pack with compressed NFTs", () => {
    const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
    const allHeld = coreVerdict({ pulls: { supported: 50, unsupported: 0, unknown: 0 }, odds });
    expect(note(allHeld.share)).not.toContain(SENTENCE);
    const someNot = coreVerdict({ pulls: { supported: 49, unsupported: 1, unknown: 0 }, odds });
    expect(note(someNot.share)).toContain("about 1 in 50 pulls");
  });
});
