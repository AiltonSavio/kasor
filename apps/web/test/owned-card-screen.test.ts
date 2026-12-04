import { describe, expect, it } from "vitest";
import { ownedCardScreen, scrollKeyOf } from "../src/lib/ownedCardScreen";

const none = { sold: false, waiting: false, checkingChain: false, ticket: false, held: false };

describe("which screen the Card's screen shows", () => {
  it("is Your Card when nothing else is going on", () => {
    expect(ownedCardScreen(none)).toBe("owned");
  });

  it("puts the sale receipt first, then the wait, the check, the ticket and the held Card", () => {
    expect(ownedCardScreen({ ...none, sold: true, waiting: true, held: true })).toBe("sold");
    expect(ownedCardScreen({ ...none, waiting: true, checkingChain: true, ticket: true })).toBe("wait");
    expect(ownedCardScreen({ ...none, checkingChain: true, ticket: true, held: true })).toBe("checking");
    expect(ownedCardScreen({ ...none, ticket: true, held: true })).toBe("ticket");
    expect(ownedCardScreen({ ...none, held: true })).toBe("held");
  });
});

describe("scrolling to the top when the Card's screen changes", () => {
  it("keys every screen but the trade ticket, which has its own address and keeps the browser's offset on Back", () => {
    expect(scrollKeyOf("sold")).toBe("sold");
    expect(scrollKeyOf("held")).toBe("held");
    expect(scrollKeyOf("checking")).toBe("checking");
    expect(scrollKeyOf("ticket")).toBeUndefined();
  });
});
