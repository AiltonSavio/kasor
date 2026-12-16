import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const SRC_ROOT = new URL("../../src/", import.meta.url).pathname;

export type NotShown = { remove: RegExp; why: string };

export function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

export function withoutComments(source: string): string {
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

export function wordHits(word: RegExp, notShown: NotShown[]): string[] {
  return files(SRC_ROOT).flatMap((file) =>
    withoutComments(readFileSync(file, "utf8"))
      .split("\n")
      .flatMap((line, index) => (word.test(line) ? [{ file, line, n: index + 1 }] : []))
      .filter((h) => word.test(notShown.reduce((line, n) => line.replace(n.remove, " "), h.line)))
      .map((h) => `${h.file.replace(SRC_ROOT, "src/")}:${h.n}: ${h.line.trim().slice(0, 90)}`),
  );
}

const STRINGS = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const JSX_TEXT = />([^<>{}\n]*[A-Za-z][^<>{}\n]*)</g;

/** Every string literal and JSX text in the app's source, comments left out: what a Player could read. */
export function playerTexts(): { where: string; text: string }[] {
  return files(SRC_ROOT).flatMap((file) => {
    const source = withoutComments(readFileSync(file, "utf8"));
    const found = [...source.matchAll(STRINGS), ...source.matchAll(JSX_TEXT)];
    return found.map((m) => ({ where: file.replace(SRC_ROOT, "src/"), text: m[1] ?? m[0] }));
  });
}
