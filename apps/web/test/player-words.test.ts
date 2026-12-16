import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NEVER_SHOWN, showsNeverShown } from "./helpers/playerWords";
import { files, SRC_ROOT, withoutComments } from "./helpers/source-words";

const STRINGS = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const JSX_TEXT = />([^<>{}\n]*[A-Za-z][^<>{}\n]*)</g;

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

function playerTextsIn(file: string): { where: string; text: string }[] {
  const source = withoutComments(readFileSync(file, "utf8"));
  const found = [...source.matchAll(STRINGS), ...source.matchAll(JSX_TEXT)];
  return found.map((m) => ({ where: file.replace(SRC_ROOT, "src/"), text: m[1] ?? m[0] }));
}

function playerTexts(): { where: string; text: string }[] {
  return files(SRC_ROOT).flatMap(playerTextsIn);
}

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
