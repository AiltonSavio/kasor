import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CardFact,
  cardDetails,
  cardFacts,
  cardPicture,
  detailsFromRecords,
  factsFromRecords,
  forgetCardFacts,
  RECORD_ABSENT_TTL_MS,
  RECORD_UNREAD_TTL_MS,
  RECORDS_KEPT,
  trustedParts,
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

describe("the Parallel belongs to the catalogue entry, so it is checked against the Card like the set (Seeker run 2026-11-26)", () => {
  const slowbro = fixture("dev-cc-mismatch-slowbro.json");
  const ticket = {
    ...slowbro,
    itemName: "2015 Twins-4,Rangers-3 Jun.14 PSA 8 Texas Rangers-Full",
    category: "Baseball",
    grade: "NM-MT 8",
    insuredValue: "120",
  };

  it("a Pokémon Slowbro never shows the baseball ticket's Parallel, set, year or population", () => {
    const facts = factsFromRecords(slowbro, undefined, "devnet");
    expect(byLabel(facts, "Parallel")).toBeUndefined();
    expect(JSON.stringify(facts)).not.toMatch(/Buxton|Rangers|2015|MLB/);
    expect(facts.map((f) => f.label)).toEqual(["Grade", "Insured value"]);
    expect(byLabel(facts, "Grade")?.value).toBe("PSA GEM-MT 10");
    expect(byLabel(facts, "Insured value")?.value).toBe("$73");
    expect(detailsFromRecords(slowbro, undefined, "devnet")).toMatchObject({
      fullName: "2023 #080 Slowbro PSA 10 Japanese Sv2a- 151 Pokemon",
      insuredValue: 73,
      population: undefined,
    });
  });

  it("the baseball ticket the entry belongs to shows that Parallel, with its set, year and population", () => {
    const facts = factsFromRecords(ticket, undefined, "mainnet");
    expect(byLabel(facts, "Parallel")).toMatchObject({
      value: "Byron Buxton MLB Debut",
      source: "Collector Crypt",
    });
    expect(byLabel(facts, "Set")?.value).toBe("Texas Rangers-Full");
    expect(byLabel(facts, "Year")?.value).toBe("2015");
    expect(byLabel(facts, "PSA population")?.value).toBe("2 of 7 graded PSA 8");
  });

  it("a Pokémon Card whose entry is its own keeps its Parallel", () => {
    const slurpuff = factsFromRecords(fixture("dev-cc-cert-slurpuff.json"), undefined, "devnet");
    expect(byLabel(slurpuff, "Parallel")?.value).toBe("Illustration Rare");
    expect(byLabel(factsFromRecords(mainCard, mainMarket, "mainnet"), "Parallel")?.value).toBe("1st Edition");
  });

  it("a catalogue entry of another set is not trusted because its year happens to match", () => {
    const sameYear = { ...slowbro, year: 2023 };
    const facts = factsFromRecords(sameYear, undefined, "devnet");
    expect(byLabel(facts, "Parallel")).toBeUndefined();
    expect(byLabel(facts, "Set")).toBeUndefined();
    expect(byLabel(facts, "Year")).toBeUndefined();
  });

  it("the rip's details and the Card's screen read the same checked facts: no Year of another collectible", () => {
    expect(trustedParts(slowbro)).toEqual({ catalogue: false, population: false });
    expect(trustedParts(ticket)).toEqual({ catalogue: true, population: true });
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

describe("the picture Collector Crypt's record names for a Card", () => {
  it("is the record's front image at the size a pull gives, on devnet and on mainnet", () => {
    expect(detailsFromRecords(devCard, devMarket, "devnet").imageUrl).toBe(devCard.images.frontM);
    expect(devCard.images.frontM).toMatch(/^https:\/\/dq63y5568o1bp\.cloudfront\.net\//);
    expect(detailsFromRecords(mainCard, mainMarket, "mainnet").imageUrl).toBe(mainCard.images.frontM);
    expect(mainCard.images.frontM).toMatch(/^https:\/\/d1xpxki1g4htqu\.cloudfront\.net\//);
  });

  it("is left out when the record has none, or names a host the app does not show pictures from", () => {
    const none = { ...(devCard as object), images: undefined };
    expect(detailsFromRecords(none, devMarket, "devnet").imageUrl).toBeUndefined();
    for (const frontM of ["https://elsewhere.example/a.jpg", "http://dq63y5568o1bp.cloudfront.net/a", 7]) {
      const other = { ...(devCard as object), images: { frontM } };
      expect(detailsFromRecords(other, devMarket, "devnet").imageUrl).toBeUndefined();
    }
  });
});

describe("reading a Card's record when Collector Crypt does not answer", () => {
  it("gives up after its time limit and says it could not read them, instead of holding the request open", async () => {
    const hangs = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as typeof fetch;
    const started = Date.now();
    const details = await cardDetails("8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy", {
      fetchFn: hangs,
      network: "devnet",
      timeoutMs: 30,
    });
    // Not "no facts": a screen keeps the facts it already shows when asking again fails.
    expect(details).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("the picture address alone", () => {
  const MINT = "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy";
  const reply = (calls: string[], gate?: Promise<void>) =>
    (async (url: string) => {
      calls.push(String(url));
      await gate;
      return new Response(JSON.stringify(String(url).endsWith("/market") ? devMarket : devCard), {
        status: 200,
      });
    }) as unknown as typeof fetch;

  it("reads the Card's record and not its market listing, once, then answers from what it kept", async () => {
    const calls: string[] = [];
    const deps = { fetchFn: reply(calls), now: () => 1_000, network: "devnet" as const };
    expect(await cardPicture(MINT, deps)).toBe(devCard.images.frontM);
    expect(calls).toEqual([`https://dev-api.collectorcrypt.com/cards/publicNft/${MINT}`]);
    expect(await cardPicture(MINT, { ...deps, now: () => 1_000 + 60_000 })).toBe(devCard.images.frontM);
    expect(calls).toHaveLength(1);
    await cardFacts(MINT, deps);
    expect(calls).toEqual([
      `https://dev-api.collectorcrypt.com/cards/publicNft/${MINT}`,
      `https://dev-api.collectorcrypt.com/cards/publicNft/${MINT}/market`,
    ]);
  });

  it("shares one read of the record between requests that arrive together", async () => {
    const calls: string[] = [];
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const deps = { fetchFn: reply(calls, gate), now: () => 1_000, network: "devnet" as const };
    const together = [cardPicture(MINT, deps), cardPicture(MINT, deps), cardDetails(MINT, deps)];
    open();
    const [a, b, details] = await Promise.all(together);
    expect(a).toBe(devCard.images.frontM);
    expect(b).toBe(devCard.images.frontM);
    expect((details as { imageUrl?: string }).imageUrl).toBe(devCard.images.frontM);
    expect(calls.filter((url) => !url.endsWith("/market"))).toHaveLength(1);
  });

  it("a Card Collector Crypt does not know (404) is not asked about again for a minute, for its picture or its facts", async () => {
    const calls: string[] = [];
    const unknown = (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const at = (now: number) => ({ fetchFn: unknown, now: () => now, network: "devnet" as const });
    expect(await cardPicture(MINT, at(1_000))).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(await cardPicture(MINT, at(1_000 + RECORD_ABSENT_TTL_MS - 1))).toBeUndefined();
    expect(await cardDetails(MINT, at(1_000 + RECORD_ABSENT_TTL_MS - 1))).toEqual({ facts: [] });
    expect(calls).toHaveLength(1);
    expect(RECORD_ABSENT_TTL_MS).toBe(60_000);
    expect(await cardPicture(MINT, { ...at(1_000 + RECORD_ABSENT_TTL_MS), fetchFn: reply(calls) })).toBe(
      devCard.images.frontM,
    );
  });

  it("a record that could not be read (an error, no answer) is asked for again sooner: after ten seconds", async () => {
    const calls: string[] = [];
    const down = (async (url: string) => {
      calls.push(String(url));
      return new Response("", { status: 500 });
    }) as unknown as typeof fetch;
    const at = (now: number) => ({ fetchFn: down, now: () => now, network: "devnet" as const });
    expect(await cardPicture(MINT, at(5))).toBeUndefined();
    expect(await cardPicture(MINT, at(5 + RECORD_UNREAD_TTL_MS - 1))).toBeUndefined();
    expect(await cardDetails(MINT, at(5 + RECORD_UNREAD_TTL_MS - 1))).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(RECORD_UNREAD_TTL_MS).toBe(10_000);
    const again: string[] = [];
    expect(await cardPicture(MINT, { ...at(5 + RECORD_UNREAD_TTL_MS), fetchFn: reply(again) })).toBe(
      devCard.images.frontM,
    );
    expect(again).toHaveLength(1);
  });

  it("keeps the records of the Cards asked for last, and no more than its limit", async () => {
    const calls: string[] = [];
    const deps = { fetchFn: reply(calls), now: () => 1_000, network: "devnet" as const };
    const mint = (i: number) => `Card${String(i).padStart(40, "x")}`;
    for (let i = 0; i <= RECORDS_KEPT; i++) await cardPicture(mint(i), deps);
    expect(calls).toHaveLength(RECORDS_KEPT + 1);
    await cardPicture(mint(RECORDS_KEPT), deps);
    expect(calls).toHaveLength(RECORDS_KEPT + 1);
    await cardPicture(mint(0), deps);
    expect(calls).toHaveLength(RECORDS_KEPT + 2);
  });

  it("logs the status or error of a failed record read, so the next failure is visible", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const status = (code: number) =>
      (async () => new Response("denied", { status: code })) as unknown as typeof fetch;
    const thrown = (async () => {
      throw new Error("connect refused");
    }) as unknown as typeof fetch;
    await cardPicture("StatusCard", { fetchFn: status(403), network: "devnet" });
    await cardPicture("ThrownCard", { fetchFn: thrown, network: "devnet" });
    await cardPicture("AbsentCard", { fetchFn: status(404), network: "devnet" });
    const lines = warn.mock.calls.map((c) => c.join(" "));
    warn.mockRestore();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/card-record.*StatusCard.*403/);
    expect(lines[1]).toMatch(/card-record.*ThrownCard.*connect refused/);
  });

  it("names itself when it reads a record, because Collector Crypt's CDN refuses a request with no User-Agent", async () => {
    const seen: (string | null)[] = [];
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("user-agent"));
      return new Response(JSON.stringify(devCard), { status: 200 });
    }) as unknown as typeof fetch;
    await cardPicture("AgentCard", { fetchFn, network: "devnet" });
    await cardFacts("AgentFacts", { fetchFn, network: "devnet" });
    expect(seen.length).toBeGreaterThan(0);
    for (const agent of seen) expect(agent).toMatch(/\S/);
  });
});
