import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { feedText, NEVER_SHOWN, showsNeverShown } from "../src/lib/playerWords";
import { selectChoices } from "../src/lib/predict/markets";
import { real } from "./helpers/predict-fixtures";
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

/**
 * Ticket 171: Ailton chose "World · Simulated" and "Simulated bet" for the World preview's markets. Those words live in
 * this one module, and no other file may say them.
 */
const WORLD_PREVIEW_WORDS = "/lib/pm/outside.ts";

/** Ticket 225: devnet's stand-in for Sell for the token is called a simulation; its words live in this one module. */
const DEVNET_SALE_WORDS = "/lib/checkout/sellFor.ts";

const OPERATOR_ONLY = /^"PNFT_LOOKUP_TABLE is required when /;

function playerTextsIn(file: string): { where: string; text: string }[] {
  const source = withoutComments(readFileSync(file, "utf8"));
  const found = [...source.matchAll(STRINGS), ...source.matchAll(JSX_TEXT)];
  return found.map((m) => ({ where: file.replace(SRC_ROOT, "src/"), text: m[1] ?? m[0] }));
}

function playerTexts(): { where: string; text: string }[] {
  return files(SRC_ROOT)
    .filter(
      (file) =>
        !file.endsWith("/lib/playerWords.ts") &&
        !file.endsWith(WORLD_PREVIEW_WORDS) &&
        !file.endsWith(DEVNET_SALE_WORDS),
    )
    .flatMap(playerTextsIn);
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

  it("a feed's Draw reads as Tie in any case", () => {
    expect(feedText("Draw")).toBe("Tie");
    expect(feedText("DRAW")).toBe("TIE");
    expect(feedText("Salt City FC vs Marsh United: draw")).toBe("Salt City FC vs Marsh United: tie");
    expect(feedText("Withdrawal")).toBe("Withdrawal");
  });
});

describe("the feed's outcome labels", () => {
  const now = BigInt(Math.floor(real.now));
  const input = { now, deadline: now + 64n * 3600n };

  it("shows a soccer game's third outcome as Tie", () => {
    const withDraw = real.events.filter((e) => JSON.stringify(e).includes('"Draw"'));
    expect(withDraw.length).toBeGreaterThan(0);
    const labels = selectChoices(withDraw, input).flatMap((c) => c.options.map((o) => o.label));
    expect(labels).toContain("Tie");
    expect(labels).not.toContain("Draw");
  });

  it("shows no word from the list in any label of the recorded feeds", () => {
    const choices = selectChoices(real.events, input);
    const texts = choices.flatMap((c) => [c.title, ...c.options.map((o) => o.label)]);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.filter(showsNeverShown)).toEqual([]);
  });
});
