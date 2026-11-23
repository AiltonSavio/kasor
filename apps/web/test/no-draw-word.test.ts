import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// On screen the instruction `draw` is called Borrow. The program, the SDK and the code keep `draw`; a Player never reads
// the word. This reads the app's source with its comments removed and fails on "Draw", "draw", "drawn", "drawing" or
// "draws" as a whole word. Identifiers such as `drawRange` or `signAndSendDraw` are not whole words and pass; a bare
// identifier or a string compared with the chain must be listed below with the reason it is never shown.
const ROOT = new URL("../src/", import.meta.url).pathname;
const WORD = /\bdraw(n|s|ing)?\b/i;

/**
 * Pieces of a line that are never shown to a Player and are removed before the line is checked: the Loan's state value
 * from the chain, an error code, an import path, a property of the service's reply, local names. Each says why.
 */
const NOT_SHOWN: { remove: RegExp; why: string }[] = [
  { remove: /"drawn"/g, why: "the Loan state read from the chain, compared with, never shown" },
  { remove: /\bconst drawn\b|\(!drawn\)/g, why: "a local name for that state" },
  {
    remove: /"loan-already-drawn"|"below-smallest-draw"/g,
    why: "error codes of the Attestor's reply; the message beside each is what is shown",
  },
  { remove: /from "\.\/draw"/g, why: "an import path" },
  {
    remove: /\bdraw: \{|outcome\.draw\b|\bconst draw\b|\bdraw \?/g,
    why: "a property of the service's reply and a local name",
  },
  { remove: /\bsignAndSendDraw\b/g, why: "an identifier" },
  { remove: /\bLoanState\.Drawn\b/g, why: "the program's state name" },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** The source without comments, keeping line numbers: block comments and `//` outside of strings are blanked. */
function withoutComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | undefined;
  while (i < source.length) {
    const c = source[i] ?? "";
    const next = source[i + 1] ?? "";
    if (quote) {
      out += c;
      if (c === "\\") {
        out += next;
        i += 2;
        continue;
      }
      if (c === quote) quote = undefined;
      i++;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const block = source.slice(i, end < 0 ? source.length : end + 2);
      out += block.replace(/[^\n]/g, " ");
      i += block.length;
    } else if (c === "/" && next === "/" && source[i - 1] !== ":") {
      const end = source.indexOf("\n", i);
      const line = source.slice(i, end < 0 ? source.length : end);
      out += " ".repeat(line.length);
      i += line.length;
    } else {
      if (c === '"' || c === "'" || c === "`") quote = c;
      out += c;
      i++;
    }
  }
  return out;
}

describe("a Player never reads the word Draw", () => {
  const hits = files(ROOT).flatMap((file) =>
    withoutComments(readFileSync(file, "utf8"))
      .split("\n")
      .flatMap((line, index) => (WORD.test(line) ? [{ file, line, n: index + 1 }] : []))
      .filter((h) => WORD.test(NOT_SHOWN.reduce((line, n) => line.replace(n.remove, " "), h.line)))
      .map((h) => `${h.file.replace(ROOT, "src/")}:${h.n}: ${h.line.trim().slice(0, 90)}`),
  );
  it("appears in no line of the app's source outside comments", () => {
    expect(hits).toEqual([]);
  });
});
