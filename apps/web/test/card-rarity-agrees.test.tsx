// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OwnedScreen } from "../src/components/OwnedScreen";
import { cardDataRead } from "../src/lib/data/cards";
import { newDataClient } from "../src/lib/data/client";
import type { Reveal } from "../src/lib/flow";
import { categoryOf, type Pack } from "../src/lib/packs";
import { cardRarity, TIERS } from "../src/lib/rarity";
import { ripDetails } from "../src/lib/ripDetails";
import { withData } from "./helpers/dataRoot";

const pack: Pack = {
  code: "eionepiece_25",
  name: "One Piece",
  category: categoryOf("eionepiece_25"),
  price: 25,
  isPublic: true,
  buybackPct: 100,
  tiers: [
    { key: "common", odds: 0.6, from: 0, to: 25, stock: undefined },
    { key: "uncommon", odds: 0.3, from: 25, to: 50, stock: undefined },
    { key: "rare", odds: 0.08, from: 50, to: 125, stock: undefined },
    { key: "epic", odds: 0.02, from: 125, to: 2501, stock: undefined },
  ],
};

/** Sabo on devnet: pulled at $48.36 and labelled Uncommon, sold back at $48.36, while its marketplace record says $125. */
const sabo = (card: { rarity: string | undefined; pulledAt: number | undefined }): Reveal => ({
  packType: pack.code,
  buyback: 48_360_000n,
  buybackEndsAt: undefined,
  card: {
    address: "5HvFi9mxquWK1BveWosdauAyue9PrEXxMT4bGfGfETMj",
    name: "2026 #120 Sabo PSA 10",
    imageUrl: "",
    insuredValue: card.pulledAt,
    rarity: card.rarity,
  },
});
const RECORD = 125;

function placesOf(reveal: Reveal) {
  const client = newDataClient();
  client.setQueryData(cardDataRead(reveal.card.address).queryKey, () => ({
    facts: [{ label: "Grade", value: "PSA 10", source: "Fixture" }],
    insuredValue: RECORD,
  }));
  const html = renderToStaticMarkup(
    withData(
      <OwnedScreen
        reveal={reveal}
        pack={pack}
        canAct
        lending={{ borrow: false, ripAgain: false }}
        onSell={() => {}}
      />,
      client,
    ),
  );
  const screen = new DOMParser().parseFromString(html, "text/html");
  const info = screen
    .querySelector('[aria-label="More about the Buyback Price"]')
    ?.getAttribute("aria-controls");
  return {
    label: screen.querySelector(".owned-grade")?.textContent?.split(" · ").at(-1),
    light: screen.querySelector(".card-page-slab")?.getAttribute("style") ?? "",
    ticked: screen.querySelector(".tier-tile.here .tier-tile-name")?.textContent,
    insured: [...screen.querySelectorAll(".owned-facts > div")]
      .find((row) => row.querySelector("dt")?.textContent?.startsWith("Insured value"))
      ?.querySelector("dd")?.textContent,
    info: screen.getElementById(info ?? "")?.textContent,
    reveal: ripDetails([], cardRarity(reveal.card, pack)).find((d) => d.label === "Rarity"),
  };
}

describe("one rarity and one insured value for a Card", () => {
  it("reads Sabo as pulled: $48.36, Uncommon in all four places and a sale at the pack's 100%", () => {
    const places = placesOf(sabo({ rarity: "Uncommon", pulledAt: 48.36 }));
    expect(places.insured).toContain("$48.36");
    expect(places.info).toBe("A sale pays $48.36, 100% of the Card's insured value of $48.36.");
    expect(places.label).toBe("Uncommon");
    expect(places.light).toContain(TIERS.uncommon.colour);
    expect(places.ticked).toBe("Uncommon");
    expect(places.reveal).toEqual({ label: "Rarity", value: "Uncommon", tier: "uncommon" });
  });

  it("keeps the vault's label when the only insured value known is the record's", () => {
    const places = placesOf(sabo({ rarity: "Uncommon", pulledAt: undefined }));
    expect(places.insured).toContain("$125.00");
    expect(places.label).toBe("Uncommon");
    expect(places.light).toContain(TIERS.uncommon.colour);
    expect(places.ticked).toBe("Uncommon");
  });

  it("places the Card by its pulled insured value in all four places when the vault gives no label", () => {
    const places = placesOf(sabo({ rarity: undefined, pulledAt: 48.36 }));
    expect(places.label).toBe("Uncommon");
    expect(places.light).toContain(TIERS.uncommon.colour);
    expect(places.ticked).toBe("Uncommon");
    expect(places.reveal).toEqual({ label: "Rarity", value: "Uncommon", tier: "uncommon" });
  });

  it("ticks no tile and lights nothing for a label the pack has no tier for", () => {
    const places = placesOf(sabo({ rarity: "Mythic", pulledAt: 48.36 }));
    expect(places.label).toBe("Mythic");
    expect(places.light).not.toContain("--tier");
    expect(places.ticked).toBeUndefined();
    expect(places.reveal).toEqual({ label: "Rarity", value: "Mythic" });
  });
});
