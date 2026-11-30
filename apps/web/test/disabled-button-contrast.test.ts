import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// QA S5: a disabled primary button kept its dimmed brass fill but its label was dark ink on it (about 1.05:1). The label of
// every disabled button must read at 4.5:1 on its own dimmed fill; the colours are computed from the CSS tokens.

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

type Rgb = [number, number, number];

function declarations(selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const block = css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, "\\.")}\\s*\\{([^}]*)\\}`));
  for (const m of (block?.[1] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
    out.set(m[1] ?? "", (m[2] ?? "").trim());
  return out;
}

const root = declarations(":root");

function parseHex(hex: string): Rgb {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

/** Splits "a 70%, b" at the top-level commas. */
function splitArgs(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  parts.push(text.slice(from).trim());
  return parts;
}

function resolve(value: string, scope: Map<string, string>): Rgb {
  const v = value.trim();
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  if (ref) {
    const next = scope.get(ref[1] ?? "") ?? root.get(ref[1] ?? "");
    if (next === undefined) throw new Error(`no token ${ref[1]}`);
    return resolve(next, scope);
  }
  if (v.startsWith("#")) return parseHex(v);
  const mix = v.match(/^color-mix\(in srgb,(.*)\)$/s);
  if (mix) {
    const [a = "", b = ""] = splitArgs(mix[1] ?? "").slice(0);
    const pa = a.match(/^(.*?)(?:\s+([\d.]+)%)?$/s);
    const pb = b.match(/^(.*?)(?:\s+([\d.]+)%)?$/s);
    const wa =
      pa?.[2] !== undefined ? Number(pa[2]) / 100 : pb?.[2] !== undefined ? 1 - Number(pb[2]) / 100 : 0.5;
    const ca = resolve(pa?.[1] ?? "", scope);
    const cb = resolve(pb?.[1] ?? "", scope);
    return ca.map((c, i) => c * wa + (cb[i] ?? 0) * (1 - wa)) as Rgb;
  }
  throw new Error(`cannot compute ${v}`);
}

function luminance([r, g, b]: Rgb): number {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe("disabled buttons stay readable", () => {
  const base = declarations(".btn");
  for (const selector of [".btn.primary", ".btn.destructive", ".btn.up", ".btn.down"]) {
    it(`${selector}: --btn-ink-disabled on --btn-fill-disabled is at least 4.5:1`, () => {
      const scope = new Map([...base, ...declarations(selector)]);
      const fill = resolve(scope.get("--btn-fill-disabled") ?? "", scope);
      const ink = resolve(scope.get("--btn-ink-disabled") ?? "", scope);
      expect(contrast(ink, fill), `${selector} disabled label`).toBeGreaterThanOrEqual(4.5);
    });
  }
});
