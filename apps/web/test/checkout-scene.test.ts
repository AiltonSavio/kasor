import { describe, expect, it } from "vitest";
import { cardFacts, checkoutScene } from "@/lib/checkout/look";
import type { WindowLook } from "@/lib/checkout/session";

const LOGO = "data:image/png;base64,iVBORw0KGgo=";
const scene = (look: Partial<WindowLook>) =>
  checkoutScene({ ribbon: "show", reveal: "rip", ...look }, { name: "Ben's Perps" });

describe("what a session's look makes the window draw", () => {
  it("draws the rip by default: the scene, the ribbon, a plain back and Kasor's Pack", () => {
    expect(scene({})).toEqual({
      scene: true,
      ribbon: true,
      back: null,
      seal: undefined,
      review: false,
      facts: false,
    });
  });

  it("hides the ribbon", () => {
    expect(scene({ ribbon: "hide" }).ribbon).toBe(false);
  });

  it("puts the App's image on the Card's back, and makes its Pack image the Pack's mark under the App's name", () => {
    expect(scene({ cardBack: LOGO }).back).toBe(LOGO);
    expect(scene({ packImage: LOGO }).seal).toEqual({ image: LOGO, name: "Ben's Perps" });
    expect(scene({ packImage: LOGO }).back).toBeNull();
  });

  it("with a review or nothing, plays no scene and shows the Card's facts; only a review reviews", () => {
    expect(scene({ reveal: "review" })).toMatchObject({ scene: false, review: true, facts: true });
    expect(scene({ reveal: "none" })).toMatchObject({ scene: false, review: false, facts: true });
  });
});

describe("the Card's facts on a window that played no rip", () => {
  const YEAR = { label: "Year", value: "2022" };
  const GRADE = { label: "Grade", value: "PSA 10" };
  it("lists the year and grade once the Card's record is read", () => {
    expect(cardFacts({ data: { facts: [YEAR, GRADE] }, isError: false })).toEqual([
      { label: "Year", value: "2022" },
      { label: "Condition", value: "PSA 10" },
    ]);
  });

  it("is still reading while the record is on its way", () => {
    expect(cardFacts({ data: undefined, isError: false })).toBe("reading");
  });

  it("says the grade could not be read when the read failed, Collector Crypt has no record, or the record names no grade", () => {
    expect(cardFacts({ data: undefined, isError: true })).toBe("unread");
    expect(cardFacts({ data: null, isError: false })).toBe("unread");
    expect(cardFacts({ data: { facts: [YEAR] }, isError: false })).toBe("unread");
  });
});
