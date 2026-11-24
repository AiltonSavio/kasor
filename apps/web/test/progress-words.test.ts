import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { files, SRC_ROOT, withoutComments } from "./helpers/source-words";

// The lines shown while something is in flight say what the Player waits for and when the wallet needs them. They never name
// our plumbing: the vendors, the services, the accounts or the program's own words. This reads every in-flight string in the
// source: `onProgress(...)`, the rip's stage lines, a button's busy label and the loading lines of the Card screens.
const IN_FLIGHT = [
  /onProgress\(\s*(?:`([^`]*)`|"([^"]*)")/g,
  /(?:busy|selling|loading|\bp\.busy === "[a-z]+")[^?\n]*\?\s*(?:`([^`]*)`|"([^"]*)")/g,
  /(?:paying|opening|pricing):\s*"([^"]*)"/g,
  /aria-live="polite">\s*\{?\s*(?:"([^"]*)"|([^<{}]+?))\s*\}?\s*</g,
];

const BANNED =
  /simulated|attestor|quote|custody|pool\b|settle|transaction|instruction|collector crypt|vault|\bchain\b|solana|deposit|signing the|program|on-chain|rpc/i;

function inFlightLines(): { file: string; text: string }[] {
  return files(SRC_ROOT).flatMap((file) => {
    const source = withoutComments(readFileSync(file, "utf8"));
    return IN_FLIGHT.flatMap((pattern) =>
      [...source.matchAll(pattern)]
        .map((m) => (m.slice(1).find((g) => g !== undefined) ?? "").trim())
        .filter((text) => text !== "")
        .map((text) => ({ file: file.replace(SRC_ROOT, "src/"), text })),
    );
  });
}

describe("the lines shown while something is in flight", () => {
  const lines = inFlightLines();

  it("finds the lines it is meant to check", () => {
    const texts = lines.map((l) => l.text);
    expect(texts).toContain("Placing the trade");
    expect(texts).toContain("Getting your loan ready");
    expect(texts).toContain("Approve in your wallet");
    expect(texts).toContain("Opening your pack");
  });

  it("never name the vendors, the services, the accounts or the program's words", () => {
    expect(lines.filter((l) => BANNED.test(l.text))).toEqual([]);
  });
});
