import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TicketSkeleton } from "../src/components/TicketSkeleton";
import type { Reveal } from "../src/lib/flow";
import { paymentLine } from "../src/lib/packPayment";

const REVEAL: Reveal = {
  packType: "pokemon_25",
  buyback: 13_600_000n,
  buybackEndsAt: undefined,
  card: {
    address: "7ZixAQiqezZ88PPvMk8ngFEpXppoUe8AphTKpmCaFy21",
    name: "Houndstone",
    imageUrl: "",
    insuredValue: 16,
    rarity: "Common",
  },
};

describe("the Borrow ticket's hand-off", () => {
  it("opens a Predictions chooser link with the Card and the market list already in place", () => {
    const html = renderToStaticMarkup(<TicketSkeleton reveal={REVEAL} selection={{ tab: "predictions" }} />);
    expect(html).toContain("Houndstone");
    expect(html).toContain("Choose a market");
    expect(html).toContain("pb-list-one");
  });

  it("draws the ticket's own shape with the Card in place, not a line of text", () => {
    const html = renderToStaticMarkup(<TicketSkeleton reveal={REVEAL} />);
    expect(html).toContain('class="ticket"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Trade");
    expect(html).toContain("Houndstone");
    expect(html).toContain('class="sk');
  });
});

describe("the pack payment's words", () => {
  it("asks for approval only from a wallet that prompts", () => {
    expect(paymentLine("paying", "Phantom")).toBe("Approve in your wallet");
    expect(paymentLine("paying", "Demo wallet")).toBe("Paying for your pack");
    expect(paymentLine("reserving", "Phantom")).toBe("Getting your pack ready");
    expect(paymentLine("confirming", "Phantom")).toBe("Confirming your payment");
  });
});
