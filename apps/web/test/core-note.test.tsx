import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoreNote } from "../src/components/CoreNote";
import { ShownOffers } from "../src/components/PageOffers";
import { coreVerdict } from "../src/lib/coreShare";
import { candidates, type Pack, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const base = candidates(parseMachines(machines))[0];
if (!base) throw new Error("fixture");
const BORROW = { split: false, borrow: true, ripAgain: false };
const note = (extra: Partial<Pack>, offers = BORROW) =>
  renderToStaticMarkup(
    <ShownOffers offers={offers}>
      <CoreNote pack={{ ...base, ...extra }} />
    </ShownOffers>,
  );
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const COMPRESSED_RATED =
  "About 1 in 19 pulls here is a compressed Card. You can keep or sell it back, but not borrow against it.";
const NEUTRAL_RATED = "About 1 in 19 pulls here is a Card you can keep or sell back, but not borrow against.";
const COMPRESSED_SOME =
  "Some pulls here are compressed Cards. You can keep or sell them back, but not borrow against them.";
const NEUTRAL_SOME = "Some pulls here are Cards you can keep or sell back, but not borrow against.";

describe("the pack screen's line about Cards that cannot be borrowed against", () => {
  it("names compressed Cards only when every unsupported pull is compressed, and states 1 in N from stated pulls", () => {
    expect(text(note({ coreShare: 0.947, coreShareFrom: "pulls", compressedOnly: true }))).toContain(
      COMPRESSED_RATED,
    );
  });
  it("names no standard when the unsupported pulls are pNFTs (pNFT lending off) or mixed", () => {
    const pnftOff = note({ coreShare: 0.947, coreShareFrom: "pulls" });
    expect(text(pnftOff)).toContain(NEUTRAL_RATED);
    expect(pnftOff).not.toMatch(/compressed|pNFT/i);
  });
  it('says "may not" when the figure counts pNFT pulls whose rule set is unconfirmed', () => {
    const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
    const v = coreVerdict({
      pulls: { supported: 45, unsupported: 1, unknown: 0, unconfirmedPnft: 4, compressed: 1 },
      odds,
    });
    expect(v).toMatchObject({ method: "pulls", share: 0.9, includesUnconfirmed: true });
    expect(v.compressedOnly).toBeUndefined();
    const html = text(
      note({ coreShare: v.share, coreShareFrom: "pulls", includesUnconfirmed: v.includesUnconfirmed }),
    );
    expect(html).toContain(
      "About 1 in 10 pulls here is a Card you can keep or sell back, but may not be able to borrow against.",
    );
    expect(html).not.toMatch(/compressed/);
    expect(text(note({ unsupportedObserved: true, includesUnconfirmed: true }))).toContain(
      "Some pulls here are Cards you can keep or sell back, but may not be able to borrow against.",
    );
  });
  it("states no number when the share comes from the tier sample, below the 20-pull floor", () => {
    const sample = note({ coreShare: 0.9464, coreShareFrom: "odds" });
    expect(text(sample)).toContain(NEUTRAL_SOME);
    expect(sample).not.toMatch(/1 in \d/);
    expect(text(note({ coreShare: 0.9464, coreShareFrom: "odds", compressedOnly: true }))).toContain(
      COMPRESSED_SOME,
    );
  });
  it("is not there at all where the page does not offer Borrow", () => {
    expect(note({ coreShare: 0.947, coreShareFrom: "pulls" }, { ...BORROW, borrow: false })).toBe("");
    expect(renderToStaticMarkup(<CoreNote pack={{ ...base, unsupportedObserved: true }} />)).toBe("");
  });
  it("is not there at all at 100% or when the share is not known", () => {
    expect(note({ coreShare: 1, coreShareFrom: "pulls" })).toBe("");
    expect(note({ coreShare: undefined })).toBe("");
  });
  it("holds only the borrow limit, not the common and epic figures the line already shows", () => {
    const html = text(note({ coreShare: 0.947, coreShareFrom: "pulls" }));
    expect(html).not.toMatch(/Common:|Epic:/);
  });
  it("warns about an observed unsupported pull without assigning it a frequency", () => {
    const html = note({ unsupportedObserved: true, compressedOnly: true });
    expect(text(html)).toContain(COMPRESSED_SOME);
    expect(html).not.toMatch(/1 in \d/);
    expect(text(note({ unsupportedObserved: true }))).toContain(NEUTRAL_SOME);
  });

  it("is gone for a pack whose pulls are all Core or pNFT, and stays for a pack with compressed NFTs", () => {
    const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
    const allHeld = coreVerdict({ pulls: { supported: 50, unsupported: 0, unknown: 0 }, odds });
    expect(note({ coreShare: allHeld.share, coreShareFrom: "pulls" })).toBe("");
    const someNot = coreVerdict({
      pulls: { supported: 49, unsupported: 1, unknown: 0, compressed: 1 },
      odds,
    });
    expect(someNot).toMatchObject({ method: "pulls", compressedOnly: true });
    expect(
      text(
        note({ coreShare: someNot.share, coreShareFrom: "pulls", compressedOnly: someNot.compressedOnly }),
      ),
    ).toContain("About 1 in 50 pulls here is a compressed Card");
  });

  it("marks a verdict compressed-only only when every unsupported pull is compressed", () => {
    const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
    const pull = (unsupported: number, compressed: number) =>
      coreVerdict({ pulls: { supported: 50 - unsupported, unsupported, unknown: 0, compressed }, odds });
    expect(pull(2, 2).compressedOnly).toBe(true);
    expect(pull(2, 1).compressedOnly).toBeUndefined();
    expect(pull(2, 0).compressedOnly).toBeUndefined();
  });
});
