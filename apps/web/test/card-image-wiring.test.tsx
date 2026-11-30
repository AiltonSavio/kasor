import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

// CardImage reads the browser's memory through one React hook. Here that hook answers with the browser's value at once, so
// the component can be called as a function and what it hands the slab can be read.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
}));

const { CardImage, CardPicture } = await import("../src/components/CardImage");
const { keptPicture, rememberPicture } = await import("../src/lib/cardPicture");

type SlabProps = {
  url?: string;
  kept?: string;
  onLoaded: (url: string) => void;
  onGaveUp: (failed: readonly string[]) => void;
};
const slabOf = (card: string, url?: string) => {
  const element = CardImage({ card, url, name: "A" });
  if (!isValidElement(element)) throw new Error("CardImage did not return an element");
  return element as ReactElement<SlabProps>;
};

const CDN = "https://dq63y5568o1bp.cloudfront.net/MpIP2dwX9IGWJUg5bUQ68GrM76Itf_Z4hR5TRDk1nQU";
const ARWEAVE = "https://arweave.net/cc6lM-qSLJWJKw23xyTreaqZpb5IvRko3NlIPQ0180U";

describe("what CardImage hands its slab", () => {
  it("one slab per Card, with the data's address and the address this browser keeps for that Card", () => {
    const card = "WiringCardOne1111111111111111111111111111111";
    const before = slabOf(card, ARWEAVE);
    expect(before.type).toBe(CardPicture);
    expect(before.key).toBe(card);
    expect(before.props).toMatchObject({ url: ARWEAVE, kept: undefined });
    rememberPicture(card, CDN);
    expect(slabOf(card, ARWEAVE).props).toMatchObject({ url: ARWEAVE, kept: CDN });
    expect(slabOf(card, undefined).props).toMatchObject({ url: undefined, kept: CDN });
    expect(slabOf("WiringCardTwo1111111111111111111111111111111", ARWEAVE).props.kept).toBeUndefined();
  });

  it("the address that loads in the slab becomes the one kept for the Card", () => {
    const card = "WiringCardThree11111111111111111111111111111";
    slabOf(card, CDN).props.onLoaded(CDN);
    expect(keptPicture(card)).toBe(CDN);
    expect(slabOf(card, undefined).props.kept).toBe(CDN);
  });

  it("an address the slab gave up on is kept no longer, and another one that failed with it changes nothing", () => {
    const card = "WiringCardFour111111111111111111111111111111";
    rememberPicture(card, CDN);
    slabOf(card, ARWEAVE).props.onGaveUp([ARWEAVE]);
    expect(keptPicture(card)).toBe(CDN);
    slabOf(card, ARWEAVE).props.onGaveUp([CDN, ARWEAVE]);
    expect(keptPicture(card)).toBeUndefined();
  });
});

describe("opening a Card large", () => {
  it("uses the address this browser keeps for the Card, so a Card whose data names none can still be opened", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { CardZoom } = await import("../src/components/CardZoom");
    const card = "WiringCardFive111111111111111111111111111111";
    const zoom = () =>
      renderToStaticMarkup(
        <CardZoom card={card} url={undefined} name="Machamp">
          <span />
        </CardZoom>,
      );
    expect(zoom()).not.toContain("card-zoom-hit");
    rememberPicture(card, CDN);
    expect(zoom()).toContain('aria-label="Show Machamp large"');
  });
});
