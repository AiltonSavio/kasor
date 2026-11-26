import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type CardFact,
  cardFacts,
  detailsFromRecords,
  factsFromRecords,
  forgetCardFacts,
} from "../src/server/cardData";

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const devCard = fixture("dev-cc-card.json");
const devMarket = fixture("dev-cc-market.json");
const mainCard = fixture("main-cc-card.json");
const mainMarket = fixture("main-cc-market.json");
const listedCard = fixture("main-cc-card-listed.json");
const listedMarket = fixture("main-cc-market-listed.json");

const byLabel = (facts: CardFact[], label: string) => facts.find((f) => f.label === label);

beforeEach(() => forgetCardFacts());

describe("what a mainnet Card says, from Collector Crypt's real record", () => {
  const facts = factsFromRecords(mainCard, mainMarket, "mainnet");
  it("names the card, set, year, grader and grade, each with its source", () => {
    expect(byLabel(facts, "Set")).toMatchObject({
      value: "Pokemon Japanese Diamond & Pearl Dawn Dash",
      source: "Collector Crypt",
    });
    expect(byLabel(facts, "Year")?.value).toBe("2007");
    expect(byLabel(facts, "Parallel")?.value).toBe("1st Edition");
    expect(byLabel(facts, "Grade")).toMatchObject({ value: "PSA GEM-MT 10", source: "Collector Crypt" });
  });
  it("links a PSA card's cert number to PSA's cert page", () => {
    expect(byLabel(facts, "Cert number")).toMatchObject({
      value: "86046287",
      href: "https://www.psacard.com/cert/86046287",
    });
  });
  it("gives the insured value as Collector Crypt's own, not a market value", () => {
    expect(byLabel(facts, "Insured value")).toMatchObject({ value: "$4,000", source: "Collector Crypt" });
  });
  it("gives the PSA population with the date it was last updated", () => {
    expect(byLabel(facts, "PSA population")).toMatchObject({
      value: "314 of 837 graded PSA 10",
      source: "Gemrate through Collector Crypt, updated 30 Oct 2026",
    });
  });
  it("shows no asking price for a card that is not listed", () => {
    expect(byLabel(facts, "Asking price")).toBeUndefined();
  });
  it("never invents a market price, a change or a chart", () => {
    const text = JSON.stringify(facts).toLowerCase();
    for (const word of ["chart", "market value", "30-day", "last sold"]) expect(text).not.toContain(word);
  });
});

describe("a listed Card", () => {
  it("shows the Collector Crypt marketplace asking price", () => {
    const facts = factsFromRecords(listedCard, listedMarket, "mainnet");
    expect(byLabel(facts, "Asking price")).toMatchObject({
      value: "$32.60",
      source: "Collector Crypt marketplace",
    });
  });
});

describe("what a devnet Card says, from devnet's real record", () => {
  const facts = factsFromRecords(devCard, devMarket, "devnet");
  it("shows what devnet has: set, year, grade, insured value", () => {
    expect(byLabel(facts, "Set")?.value).toBe("One Piece EB02-Extra Booster -Anime 25th Collection-");
    expect(byLabel(facts, "Grade")?.value).toBe("PSA MINT 9");
    expect(byLabel(facts, "Insured value")?.value).toBe("$4,843");
  });
  it("shows no cert number: a devnet record's cert is a test value that cannot be checked against its slab", () => {
    expect(byLabel(facts, "Cert number")).toBeUndefined();
  });
  it("has no population and no asking price, so shows neither", () => {
    expect(byLabel(facts, "PSA population")).toBeUndefined();
    expect(byLabel(facts, "Asking price")).toBeUndefined();
  });
});

describe("a field appears only when its source returned it", () => {
  it("skips empty, null and missing values", () => {
    const facts = factsFromRecords(
      { set: "", year: null, insuredValue: "0", gradingCompany: "PSA" },
      undefined,
      "mainnet",
    );
    expect(facts).toEqual([]);
  });
});

describe("cardFacts", () => {
  const reply = (calls: string[]) =>
    (async (url: string) => {
      calls.push(String(url));
      return new Response(JSON.stringify(String(url).endsWith("/market") ? devMarket : devCard), {
        status: 200,
      });
    }) as unknown as typeof fetch;
  it("reads the record and the market state once, then answers from the cache", async () => {
    const calls: string[] = [];
    const mint = "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy";
    const first = await cardFacts(mint, { fetchFn: reply(calls), now: () => 1_000, network: "devnet" });
    expect(first.length).toBeGreaterThan(0);
    expect(calls).toHaveLength(2);
    await cardFacts(mint, { fetchFn: reply(calls), now: () => 1_000 + 60_000, network: "devnet" });
    expect(calls).toHaveLength(2);
    await cardFacts(mint, { fetchFn: reply(calls), now: () => 1_000 + 6 * 60_000, network: "devnet" });
    expect(calls).toHaveLength(4);
  });
  it("answers with no facts, and remembers nothing, when the record cannot be read", async () => {
    const down = (async () => new Response("", { status: 500 })) as unknown as typeof fetch;
    expect(await cardFacts("m", { fetchFn: down, now: () => 5, network: "devnet" })).toEqual([]);
  });
});

describe("the numbers behind the facts", () => {
  it("gives insured value and population from a mainnet record, and no asking price when unlisted", () => {
    const d = detailsFromRecords(mainCard, mainMarket, "mainnet");
    expect(d.insuredValue).toBe(4000);
    expect(d.population).toEqual({ atGrade: 314, total: 837, updated: "2026-10-30T18:47:50.631Z" });
    expect(d.askPrice).toBeUndefined();
  });
  it("gives the asking price of a listed card", () => {
    expect(detailsFromRecords(listedCard, listedMarket, "mainnet").askPrice).toBe(32.6);
  });
  it("gives the insured value and nothing invented for a devnet card", () => {
    const d = detailsFromRecords(devCard, devMarket, "devnet");
    expect(d.insuredValue).toBeCloseTo(4843.44, 2);
    expect(d.population).toBeUndefined();
    expect(d.askPrice).toBeUndefined();
  });
});

describe("the full name", () => {
  it("is Collector Crypt's item name", () => {
    expect(detailsFromRecords(mainCard, mainMarket, "mainnet").fullName).toBe(
      "2007 #nan Leafeon LV.X-Holo 1st Edition PSA 10 Japanese Diamond & Pearl Dawn Dash Pokemon",
    );
    expect(detailsFromRecords({}, undefined, "devnet").fullName).toBeUndefined();
  });
});

describe("a record that contradicts the Card itself (Collector Crypt's devnet data, real records)", () => {
  const luffy = fixture("dev-cc-mismatch-luffy.json");
  const slowking = fixture("dev-cc-mismatch-slowking.json");

  it("drops the set, the year and the population of another card, and keeps the Card's own facts", () => {
    for (const record of [luffy, slowking]) {
      const facts = factsFromRecords(record, undefined, "devnet");
      expect(byLabel(facts, "Set")).toBeUndefined();
      expect(byLabel(facts, "Year")).toBeUndefined();
      expect(byLabel(facts, "PSA population")).toBeUndefined();
      expect(byLabel(facts, "Grade")?.value).toMatch(/^PSA /);
      expect(byLabel(facts, "Cert number")).toBeUndefined();
      expect(byLabel(facts, "Insured value")?.value).toMatch(/^\$/);
      expect(detailsFromRecords(record, undefined, "devnet").population).toBeUndefined();
    }
  });

  it("shows nothing of the Joe Montana set for the Luffy slab", () => {
    const text = JSON.stringify(factsFromRecords(luffy, undefined, "devnet"));
    expect(text).not.toMatch(/Kaboom|2021|Montana/);
  });
});

describe("a record that agrees with the Card (a real mainnet pull)", () => {
  const record = fixture("main-cc-consistent-bulbasaur.json");

  it("keeps the set, the year and the population", () => {
    const facts = factsFromRecords(record, undefined, "mainnet");
    expect(byLabel(facts, "Year")?.value).toBe("2026");
    expect(byLabel(facts, "Set")?.value).toBe("Pokemon Mep EN-Me Black Star Promo");
    expect(byLabel(facts, "PSA population")).toBeDefined();
    expect(detailsFromRecords(record, undefined, "mainnet").population).toBeDefined();
  });
});

describe("the cert number is shown only where it can be checked (phone test 2026-11-26, defect 3)", () => {
  // The app showed Collector Crypt's gradingID; the slab photographs read another number (Chopper 147610161, Slurpuff 163965691),
  // and Chopper's own front image path names a third (cert/200058590).
  it("never on devnet, for the two Cards of the phone test", () => {
    for (const name of ["dev-cc-cert-chopper.json", "dev-cc-cert-slurpuff.json"]) {
      const facts = factsFromRecords(fixture(name), undefined, "devnet");
      expect(byLabel(facts, "Cert number")).toBeUndefined();
      expect(byLabel(facts, "Grade")?.value).toMatch(/^PSA /);
    }
  });

  it("on mainnet, linked to PSA's cert page, unless the record's own image names another cert", () => {
    expect(byLabel(factsFromRecords(mainCard, mainMarket, "mainnet"), "Cert number")?.href).toBe(
      "https://www.psacard.com/cert/86046287",
    );
    const contradicted = {
      ...(mainCard as object),
      frontImage: "https://d1htnxwo4o0jhw.cloudfront.net/cert/200058590/q9imm3-p5UW9iVlg29-TSA.jpg",
    };
    expect(byLabel(factsFromRecords(contradicted, mainMarket, "mainnet"), "Cert number")).toBeUndefined();
  });
});
