import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PredictionOutcomes } from "../src/components/PredictionPanel";
import { outcomeTone } from "../src/lib/predict/outcome";
import { answerTone } from "../src/lib/predict/question";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const token = (name: string) => css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1] as string;

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const rule = (selector: string) =>
  css.match(new RegExp(`${selector.replace(/[.]/g, "\\.")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

describe("answer key tones", () => {
  it("Up and Yes take the gain tone, Down and No the loss tone; teams and other labels take none", () => {
    expect(answerTone("Up")).toBe("profit");
    expect(answerTone("Yes")).toBe("profit");
    expect(answerTone("Down")).toBe("loss");
    expect(answerTone("No")).toBe("loss");
    for (const l of ["Eagles", "Over 3.5", "Upton Rovers", "Nova FC", "No Limit FC", "Yes Men", "Noah FC"])
      expect(answerTone(l)).toBeUndefined();
  });
  it("gives a key the same tone as the placed bet's tag, for any label that tag colours", () => {
    for (const l of ["Up ", "Up (BTC)", "Down", "Down (ETH)", "Yes", "No"])
      expect(answerTone(l)).toBe(outcomeTone(l));
  });
  it("keeps the tone border under the pointer: a hover rule at least as specific as the generic one", () => {
    expect(css).toMatch(
      /\.outcome-btn\.answer-key\.tone-profit:not\(\.on\):hover:not\(:disabled, :active\)\s*\{\s*border-color: var\(--profit\)/,
    );
    expect(css).toMatch(
      /\.outcome-btn\.answer-key\.tone-loss:not\(\.on\):hover:not\(:disabled, :active\)\s*\{\s*border-color: var\(--loss\)/,
    );
  });
  it("uses the existing --profit and --loss tokens in chosen and unchosen states", () => {
    expect(rule(".outcome-btn.answer-key.tone-profit")).toContain("var(--profit)");
    expect(rule(".outcome-btn.answer-key.tone-loss")).toContain("var(--loss)");
    expect(rule(".outcome-btn.answer-key.on.tone-profit")).toMatch(/background:\s*var\(--profit\)/);
    expect(rule(".outcome-btn.answer-key.on.tone-loss")).toMatch(/background:\s*var\(--loss\)/);
  });
  it("keeps 4.5:1 for the text in both states", () => {
    const ground = token("ground");
    const keyStops = css.match(
      /\.outcome-btn\.answer-key \{[^}]*linear-gradient\(180deg, (#[0-9a-f]{6}), (#[0-9a-f]{6})\)/i,
    );
    expect(keyStops).not.toBeNull();
    for (const t of ["profit", "loss"]) {
      for (const stop of [keyStops?.[1], keyStops?.[2]] as string[]) {
        expect(contrast(token(t), stop)).toBeGreaterThanOrEqual(4.5);
      }
      expect(rule(`.outcome-btn.answer-key.on.tone-${t}`)).toMatch(/color:\s*var\(--ground\)/);
      expect(contrast(ground, token(t))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

const opt = (label: string) => ({
  marketId: `m-${label}`,
  label,
  yesPriceUsd: 400_000n,
  noPriceUsd: 600_000n,
});
const choice = (labels: string[], kind: "crypto" | "sports") =>
  ({
    eventId: "e",
    title: "t",
    kind,
    closeTime: 0n,
    options: labels.map(opt),
    fill: "keeper",
    minOrder: 5_000_000n,
    maxOrder: null,
  }) as unknown as Parameters<typeof PredictionOutcomes>[0]["choice"];

const keys = (c: ReturnType<typeof choice>, picked?: string) =>
  [
    ...renderToStaticMarkup(
      <PredictionOutcomes
        choice={c}
        strikeId={undefined}
        outcomeKey={picked}
        closes="soon"
        onStrike={() => undefined}
        onOutcome={() => undefined}
      />,
    ).matchAll(/<button[^>]*class="([^"]*)"/g),
  ].map((m) => m[1]);

describe("the answer keys' markup", () => {
  it("Up and Down carry the gain and loss tones, chosen or not", () => {
    expect(keys(choice(["Up", "Down"], "crypto"))).toEqual([
      "outcome-btn answer-key tone-profit",
      "outcome-btn answer-key tone-loss",
    ]);
    expect(keys(choice(["Up", "Down"], "crypto"), "m-Up:yes")).toEqual([
      "outcome-btn answer-key on tone-profit",
      "outcome-btn answer-key tone-loss",
    ]);
    expect(keys(choice(["Up", "Down"], "crypto"), "m-Down:yes")[1]).toBe(
      "outcome-btn answer-key on tone-loss",
    );
  });
  it("Yes and No carry the gain and loss tones on a price event's keys", () => {
    const strike = choice(["$100k", "$104k"], "crypto");
    expect(keys(strike, "m-$100k:yes")).toEqual([
      "outcome-btn answer-key on tone-profit",
      "outcome-btn answer-key tone-loss",
    ]);
  });
  it("a two-team market has no tone, chosen or not", () => {
    expect(keys(choice(["Eagles", "Cowboys"], "sports"), "m-Eagles:yes")).toEqual([
      "outcome-btn answer-key on",
      "outcome-btn answer-key",
    ]);
  });
});
