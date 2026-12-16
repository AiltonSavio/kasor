import { describe, expect, it } from "vitest";
import { NEVER_SHOWN, showsNeverShown } from "./helpers/playerWords";
import { playerTexts } from "./helpers/source-words";

const NOT_SHOWN = new Set([
  '"drawn"',
  '"reclaim"',
  '"reclaimed"',
  '"forfeited"',
  '"loan-already-drawn"',
  '"below-smallest-draw"',
  '"draw-too-large"',
  '"draw-attested"',
  '"draw-refused"',
  '"draw-unavailable"',
  '"draw-preflight-refused"',
  '"above-total-cap-forfeited-principal"',
  '"./draw"',
  '"../draw"',
  '"@/lib/simulated"',
  '"simulated-trade"',
]);

const OPERATOR_ONLY = /^"PNFT_LOOKUP_TABLE is required when /;

describe("a Player never reads a word the app keeps for itself", () => {
  it("no string or JSX text in the app's source holds one", () => {
    const hits = playerTexts().filter(
      ({ text }) => !NOT_SHOWN.has(text) && !OPERATOR_ONLY.test(text) && showsNeverShown(text),
    );
    expect(hits.map((h) => `${h.where}: ${h.text.slice(0, 80)}`)).toEqual([]);
  });

  it("the list catches each word in its forms, and not a name that only contains it", () => {
    for (const bad of [
      "Draw",
      "a draw",
      "Simulated",
      "simulated trade",
      "forfeit",
      "Forfeited",
      "Reclaim",
      "pNFT",
      "Core",
      "Metaplex",
    ])
      expect(showsNeverShown(bad), bad).toBe(true);
    for (const fine of ["Practice", "Tie", "Repay", "Borrow", "Hardcore", "drawRange", "Corey"])
      expect(showsNeverShown(fine), fine).toBe(false);
    expect(NEVER_SHOWN.length).toBeGreaterThanOrEqual(5);
  });
});
