import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreNote } from "../src/components/CoreNote";
import { coreVerdict } from "../src/lib/coreShare";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const base = candidates(parseMachines(machines))[0];
if (!base) throw new Error("fixture");
const note = (share: number | undefined, from: "pulls" | "odds" | undefined = "pulls") =>
  renderToStaticMarkup(<CoreNote pack={{ ...base, coreShare: share, coreShareFrom: from }} />);
const SENTENCE = "borrow against";
const KEEP_OR_SELL = "You can keep or sell them back, but not borrow against them.";

describe("the pack screen's line about Cards that cannot be borrowed against", () => {
  it("names the kind of Card and what can still be done with it, with 1 in N when the rate rests on stated pulls", () => {
    expect(note(0.947)).toContain(`About 1 in 19 pulls here is a compressed Card. ${KEEP_OR_SELL}`);
    expect(note(0.9)).toContain("About 1 in 10 pulls");
  });
  it("states no number when the share comes from the tier sample, below the 20-pull floor", () => {
    const html = note(0.9464, "odds");
    expect(html).toContain(`Some pulls here are compressed Cards. ${KEEP_OR_SELL}`);
    expect(html).not.toMatch(/1 in \d/);
  });
  it("says nothing of it at 100% or when the share is not known (the (i) itself stays)", () => {
    expect(note(1)).not.toContain(SENTENCE);
    expect(note(undefined)).not.toContain(SENTENCE);
    expect(note(1)).toContain("info-btn");
  });

  it("warns about an observed unsupported pull without assigning it a frequency", () => {
    const html = renderToStaticMarkup(<CoreNote pack={{ ...base, unsupportedObserved: true }} />);
    expect(html).toContain(`Some pulls here are compressed Cards. ${KEEP_OR_SELL}`);
    expect(html).not.toMatch(/1 in \d/);
  });

  it("is gone for a pack whose pulls are all Core or pNFT, and stays for a pack with compressed NFTs", () => {
    const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
    const allHeld = coreVerdict({ pulls: { supported: 50, unsupported: 0, unknown: 0 }, odds });
    expect(note(allHeld.share, allHeld.method === "unknown" ? undefined : allHeld.method)).not.toContain(
      SENTENCE,
    );
    const someNot = coreVerdict({ pulls: { supported: 49, unsupported: 1, unknown: 0 }, odds });
    expect(someNot.method).toBe("pulls");
    expect(note(someNot.share, "pulls")).toContain("About 1 in 50 pulls");
  });
});
