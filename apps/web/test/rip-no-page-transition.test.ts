import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("the rip moves to the Card's screen without a page transition", () => {
  it("the purchase opens the Card's screen with a plain navigation", () => {
    const app = read("../src/components/App.tsx");
    const deliver = app.match(/rip\.deliver\(([\s\S]*?)\);\n/)?.[1] ?? "";
    expect(deliver).toContain("router.push(cardPath(reveal.card.address))");
    expect(deliver).not.toContain("runPageTransition");
  });
});
