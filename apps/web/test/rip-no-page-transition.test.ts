// The rip changes the address to the Card's while it is still on screen (Ailton's Seeker, 2026-11-29: a blink a few seconds
// into every rip). That change is not a page transition: the rip covers the window and lands on the Card's screen itself.
// What the mounted rip does to page changes is in rip-covers-page.test.tsx; this is the purchase's own call.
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
