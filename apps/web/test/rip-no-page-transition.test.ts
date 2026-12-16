import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("the rip moves to the Card's screen without a page transition", () => {
  it("the purchase opens the Card's screen with a plain navigation", () => {
    const checkout = read("../src/components/tokens/useTokenCheckout.ts");
    expect(checkout).toContain("rip.deliver(reveal, () => place.land(s.id, reveal.card.address))");
    const store = read("../src/components/tokens/MintStore.tsx");
    const deliver = store.match(/land: \(id, card\) => \{([\s\S]*?)\n\s*\}/)?.[1] ?? "";
    expect(deliver).toContain("router.push(cardCheckoutPath(card, id))");
    expect(deliver).not.toContain("runPageTransition");
  });
});
