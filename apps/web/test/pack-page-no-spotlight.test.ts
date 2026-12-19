import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const src = (file: string) => readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
/** Every component of a token's page, wherever it is split to. */
const tokenPage = readdirSync(new URL("../src/components/tokens", import.meta.url), {
  recursive: true,
  encoding: "utf8",
})
  .filter((file) => file.endsWith(".tsx"))
  .map((file) => `tokens/${file}`);

describe("no spotlight over a pack's own page", () => {
  it("the spotlight image is painted only by the main page's stage beam, the wait's beam and How it works' beam", () => {
    const painters = [...css.matchAll(/([^{}]+)\{[^{}]*spot\.webp[^{}]*\}/g)].map((m) =>
      (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim(),
    );
    expect([...new Set(painters)]).toEqual([".vault-beam", ".card-wait-beam", ".story-beam"]);
  });

  it("the pack page and its skeleton stand on a stage without the beam", () => {
    expect(src("tokens/Shelf.tsx")).toMatch(/<VaultStage className="pack-stage" spotlight=\{false\}/);
    expect(src("PackSkeletons.tsx")).toMatch(/<VaultStage className="pack-stage" spotlight=\{false\}/);
    for (const file of [...tokenPage, "PackSkeletons.tsx", "PackCarousel.tsx"]) {
      expect(src(file)).not.toContain('className="vault-beam"');
    }
  });

  it("no stage rule draws light above a pack-page stage", () => {
    expect(css).not.toMatch(/\.pack-stage[^{]*(::before|::after|\.vault-beam)\s*\{/);
  });
});
