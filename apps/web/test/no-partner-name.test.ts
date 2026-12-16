import { describe, expect, it } from "vitest";
import { PHYSICAL_CARD_GUIDE } from "../src/lib/vaultPartner";
import { playerTexts } from "./helpers/source-words";

/** The vault partner's name, in any spacing or case, joined or not; its partner terms forbid using it. */
const PARTNER_NAME = /collector(?:\s|&nbsp;| )*crypt/i;

/** Strings that hold the name but that no Player reads as words, each with why. */
const NOT_READ: { text: string; why: string }[] = [
  { text: '"https://dev-gacha.collectorcrypt.com"', why: "the devnet Pack API the server calls" },
  { text: '"https://dev-api.collectorcrypt.com"', why: "the devnet Card API the server calls" },
  { text: '"https://gacha.collectorcrypt.com"', why: "the mainnet Pack API the server calls" },
  { text: '"https://api.collectorcrypt.com"', why: "the mainnet Card API the server calls" },
  { text: '"nft-dev.collectorcrypt.com"', why: "a host Card pictures are loaded from" },
  { text: '"nft.collectorcrypt.com"', why: "a host Card pictures are loaded from" },
  {
    text: JSON.stringify(PHYSICAL_CARD_GUIDE),
    why: "the one link a holder needs to have the physical Card shipped",
  },
];

const named = (text: string) => PARTNER_NAME.test(text);

describe("a Player never reads our vault partner's name", () => {
  it("no string or JSX text in the app's source holds it, apart from the addresses on the list", () => {
    const allowed = new Set(NOT_READ.map((n) => n.text));
    const hits = playerTexts().filter(({ text }) => named(text) && !allowed.has(text));
    expect(hits.map((h) => `${h.where}: ${h.text.slice(0, 80)}`)).toEqual([]);
  });

  it("every address on the list is still in the source, so the list cannot grow stale", () => {
    const texts = new Set(playerTexts().map((t) => t.text));
    expect(NOT_READ.filter((n) => !texts.has(n.text)).map((n) => n.text)).toEqual([]);
  });

  it("the name is caught in its forms, and the app's own codes and names that only contain a part are not", () => {
    for (const bad of [
      "Collector Crypt",
      "collector crypt's buyback",
      "CollectorCrypt",
      "Collector&nbsp;Crypt",
      "Collector Crypt",
      "https://collectorcrypt.com/marketplace",
    ])
      expect(named(bad), bad).toBe(true);
    for (const fine of [
      "collector-crypt-busy",
      "card-not-collector-crypts",
      "Collectors",
      "our vault partner",
    ])
      expect(named(fine), fine).toBe(false);
  });
});
