// Ticket 43: `?ref=<code>` is kept in the browser through the rip and the borrow.
import { describe, expect, it } from "vitest";
import { captureReferral, currentReferral, parseRefCode, REF_LAPSE_MS } from "@/lib/referral";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

const DAY = 86_400_000;

describe("a referral code in the address", () => {
  it("accepts a streamer's handle, in lower case, and refuses anything else", () => {
    expect(parseRefCode("CardsIO")).toBe("cardsio");
    expect(parseRefCode("ana_rips-24")).toBe("ana_rips-24");
    expect(parseRefCode("a")).toBeUndefined();
    expect(parseRefCode("x".repeat(33))).toBeUndefined();
    expect(parseRefCode("<script>")).toBeUndefined();
    expect(parseRefCode("-lead")).toBeUndefined();
    expect(parseRefCode(null)).toBeUndefined();
  });

  it("is kept from the visit, and the last valid one wins", () => {
    const storage = memoryStorage();
    expect(captureReferral("?c=onepiece&ref=cardsio", storage, 1000)).toBe("cardsio");
    expect(currentReferral(storage, 2000)).toBe("cardsio");
    // a visit without a code or with a bad one keeps the code there was
    captureReferral("?c=onepiece", storage, 3000);
    captureReferral("?ref=%3Cbad%3E", storage, 4000);
    expect(currentReferral(storage, 5000)).toBe("cardsio");
    captureReferral("?ref=ana", storage, 6000);
    expect(currentReferral(storage, 7000)).toBe("ana");
  });

  it("lapses 30 days after the visit that brought it", () => {
    const storage = memoryStorage();
    captureReferral("?ref=cardsio", storage, 0);
    expect(REF_LAPSE_MS).toBe(30 * DAY);
    expect(currentReferral(storage, 30 * DAY - 1)).toBe("cardsio");
    expect(currentReferral(storage, 30 * DAY)).toBeUndefined();
  });

  it("ignores what storage holds that the app did not write", () => {
    const storage = memoryStorage();
    storage.setItem("kasor:ref", '{"code":"<b>","at":0}');
    expect(currentReferral(storage, 1)).toBeUndefined();
    storage.setItem("kasor:ref", "not json");
    expect(currentReferral(storage, 1)).toBeUndefined();
  });
});
