import { describe, expect, it } from "vitest";
import type { Reveal } from "@/lib/flow";
import { insuredOf, pullBy, withKeptPull } from "@/lib/keptPull";
import type { PurchaseView } from "@/lib/purchaseView";

const SABO = "5HvFi9mxquWK1BveWosdauAyue9PrEXxMT4bGfGfETMj";

const opened = (card: { rarity?: string; insuredValue?: number }): Reveal => ({
  packType: "eionepiece_25",
  buyback: 48_360_000n,
  buybackEndsAt: undefined,
  card: {
    address: SABO,
    name: "2026 #120 Sabo PSA 10",
    imageUrl: "",
    insuredValue: undefined,
    rarity: undefined,
    ...card,
  },
});

const bought = (address: string, card: { rarity?: string; insuredValue?: number }) =>
  ({
    id: "p1",
    card: {
      address,
      name: "Sabo",
      imageUrl: undefined,
      rarity: undefined,
      insuredValue: undefined,
      final: true,
      ...card,
    },
  }) as PurchaseView;

describe("a Card opened without its rip in this tab", () => {
  it("takes the vault's label and the pulled insured value Kasor kept when it bought the Card", () => {
    const shown = withKeptPull(opened({}), [bought(SABO, { rarity: "Uncommon", insuredValue: 48.36 })]);
    expect(shown.card).toMatchObject({ rarity: "Uncommon", insuredValue: 48.36 });
  });

  it("keeps what this tab's rip already knows", () => {
    const shown = withKeptPull(opened({ rarity: "Rare", insuredValue: 60 }), [
      bought(SABO, { rarity: "Uncommon", insuredValue: 48.36 }),
    ]);
    expect(shown.card).toMatchObject({ rarity: "Rare", insuredValue: 60 });
  });

  it("takes nothing from another Card's purchase, or when no purchase is known", () => {
    const other = withKeptPull(opened({}), [bought("Other111", { rarity: "Epic", insuredValue: 900 })]).card;
    expect([other.rarity, other.insuredValue]).toEqual([undefined, undefined]);
    expect(withKeptPull(opened({}), undefined).card.rarity).toBeUndefined();
  });

  it("reads the insured value in the agreed order: this tab's rip, then Kasor's purchase record, then the public record", () => {
    const kept = [bought(SABO, { insuredValue: 48.36 })];
    const RECORD = 125;
    expect(insuredOf(withKeptPull(opened({ insuredValue: 40 }), kept), RECORD)).toBe(40);
    expect(insuredOf(withKeptPull(opened({}), kept), RECORD)).toBe(48.36);
    expect(insuredOf(withKeptPull(opened({}), []), RECORD)).toBe(RECORD);
  });
});

describe("a Card whose checkout names its pull", () => {
  const pull = { wallet: "Ana", pack: "pokemon_100", rarity: "Epic", insuredValue: 926.58 };

  it("takes the pull's Pack, label and insured value, with nothing kept in this browser", () => {
    expect(withKeptPull({ ...opened({}), packType: "" }, undefined, pullBy("Ana", pull))).toMatchObject({
      packType: "pokemon_100",
      card: { rarity: "Epic", insuredValue: 926.58 },
    });
  });

  it("believes the newest pull over an older rip or Purchase of the same Card", () => {
    const older = [bought(SABO, { rarity: "Common", insuredValue: 20 })];
    expect(withKeptPull(opened({}), older, { wallet: "Ana", pack: "pokemon_100" })).toMatchObject({
      packType: "pokemon_100",
      card: { rarity: undefined, insuredValue: undefined },
    });
  });

  it("says nothing of a pull to a wallet that got the Card some other way", () => {
    expect(pullBy("Ben", pull)).toBeUndefined();
    expect(pullBy(undefined, pull)).toBeUndefined();
  });
});
