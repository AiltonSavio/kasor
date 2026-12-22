import { expect, it } from "vitest";
import { studioDesign } from "@/app/dev/creator-fixtures";
import { gamesFor, gamesLine, modePolicy, type PageRead, roomPair } from "@/lib/games/availability";
import { tabOf } from "@/lib/navigation";
import type { Pack } from "@/lib/packs";
import { gamesPath, parseRoute } from "@/lib/routes";
import home from "./fixtures/home/packs.json";

const catalog = home.packs as Pack[];
const selected = "eionepiece_25";
const page = { ...studioDesign, draft: { ...studioDesign.draft, packs: [selected, "eionepiece_50"] } };
const input = {
  page,
  mint: page.draft.mint,
  network: "devnet",
  selected,
  catalog,
  stale: false,
  policy: { ...modePolicy, room: { state: "available", href: "/dev/games/waiting" } },
} as const;
const questions = [
  {
    id: "grade" as const,
    title: "Grade?",
    answers: [
      { label: "PSA 10", price: "12500000", odds: 0.5 },
      { label: "Other", price: "12500000", odds: 0.5 },
    ],
  },
];

it("uses the cheapest offered Answer before the Room", () => {
  const games = gamesFor({ ...input, questions });
  expect(gamesLine(games)).toBe("Multiplayer games from 12.50 USDC");
  expect(games[1]).toMatchObject({
    state: "available",
    entryFrom: true,
    href: `/packs/eionepiece_25/split?token=${page.draft.mint}&design=legacy.1&source=button`,
  });
  expect(games[2].state).toBe("paused");
});
const devnet = catalog.filter((p) =>
  [
    "eionepiece_25",
    "onepiece_50",
    "eionepiece_50",
    "eionepiece_100",
    "eionepiece_250",
    "eionepiece_2500",
    "pokemon_50",
    "eipokemon_50",
    "eipokemon_100",
    "eipokemon_250",
    "eiriftbound_50",
  ].includes(p.code),
);

it.each([
  ["eionepiece_25", "eionepiece_25", "eionepiece_50", 37_500_000n],
  ["onepiece_50", "onepiece_50", "eionepiece_100", 75_000_000n],
  ["eionepiece_50", "eionepiece_50", "eionepiece_100", 75_000_000n],
  ["eionepiece_100", "eionepiece_100", "eionepiece_250", 175_000_000n],
  ["eionepiece_250", "eionepiece_100", "eionepiece_250", 175_000_000n],
  ["pokemon_50", "pokemon_50", "eipokemon_100", 75_000_000n],
  ["eipokemon_50", "eipokemon_50", "eipokemon_100", 75_000_000n],
  ["eipokemon_100", "eipokemon_100", "eipokemon_250", 175_000_000n],
  ["eipokemon_250", "eipokemon_100", "eipokemon_250", 175_000_000n],
] as const)("pairs %s with the adjacent price in the same collection", (code, low, high, entry) => {
  for (const list of [devnet, [...devnet].reverse()]) {
    const pair = roomPair(list, code);
    expect(pair?.low?.code).toBe(low);
    expect(pair?.high?.code).toBe(high);
  }
  expect(gamesFor({ ...input, catalog: devnet, selected: code, policy: modePolicy })[0]).toMatchObject({
    state: "paused",
    entry,
  });
});
it("prefers the selected Pack's own family when two Packs share the next price, in any catalog order", () => {
  for (const list of [devnet, [...devnet].reverse()]) {
    expect(roomPair(list, "eionepiece_25")?.high.code).toBe("eionepiece_50");
    const top = list.filter((p) => p.price <= 100);
    expect(roomPair(top, "eionepiece_100")?.low.code).toBe("eionepiece_50");
  }
});
it("pairs $250 with $500 when it is on sale, and $500 looks down to $250", () => {
  const deep = devnet.find((p) => p.code === "eionepiece_250") as Pack;
  const list = [...devnet, { ...deep, code: "eionepiece_500", price: 500 }];
  for (const code of ["eionepiece_250", "eionepiece_500"]) {
    const pair = roomPair(list, code);
    expect([pair?.low.code, pair?.high.code]).toEqual(["eionepiece_250", "eionepiece_500"]);
  }
});
it("keeps Packs above $500 out of rooms", () => {
  expect(roomPair(devnet, "eionepiece_2500")).toBeUndefined();
  expect(gamesFor({ ...input, catalog: devnet, selected: "eionepiece_2500" })[0]).toMatchObject({
    state: "unsupported",
    reason: "Mystery Pack Rooms use Packs up to $500.",
  });
});
it("needs a listed selection and another price in the same collection", () => {
  expect(roomPair(devnet, "missing")).toBeUndefined();
  expect(
    roomPair(
      devnet.filter((p) => p.price === 50),
      "pokemon_50",
    ),
  ).toBeUndefined();
  const [room] = gamesFor({ ...input, catalog: devnet, selected: "eiriftbound_50" });
  expect(room).toMatchObject({
    state: "unsupported",
    reason: "This Game needs a second Pack price in this collection.",
    action: "Back to Packs",
  });
  expect(room.entry).toBeUndefined();
});
it("drops all offers for a stale catalog, missing selection or no live modes", () => {
  for (const games of [
    gamesFor({ ...input, stale: true, questions }),
    gamesFor({ ...input, selected: "missing", questions }),
    gamesFor({ ...input, policy: modePolicy, questions: [] }),
  ]) {
    expect(gamesLine(games)).toBe("Multiplayer games");
    expect(games.some((g) => g.state === "available" || g.href)).toBe(false);
  }
});
it("returns nothing on mainnet", () =>
  expect(gamesFor({ ...input, questions, network: "mainnet" })).toEqual([]));
it("keeps the mint in the Tokens tab and the Pack in the query", () => {
  const href = gamesPath("mint", "a/b");
  expect(href).toBe("/tokens/mint/games?pack=a%2Fb");
  expect(parseRoute(href)).toEqual({ name: "games", mint: "mint" });
  expect(tabOf(href)).toBe("tokens");
});

it.each(["full", "expired", "paused", "waiting"] as const)(
  "never quotes a %s seat on the Games screen",
  (state) => {
    const games = gamesFor({ ...input, questions, policy: { ...modePolicy, split: state } });
    expect(games[1]).toMatchObject({ state, action: "Back to Packs" });
    expect(gamesLine(games)).toBe("Multiplayer games");
    expect(games[1].href).toBeUndefined();
  },
);
it("sells Answers on every token page: claimed or not, with the old setting on, off or never saved", () => {
  const { draft } = page;
  const off = { split: false, borrow: false, ripAgain: false };
  const pages: [PageRead, string][] = [
    [null, "none"],
    [{ ...page, draft: { ...draft, actions: undefined } }, `${page.id}.${page.revision}`],
    [{ ...page, draft: { ...draft, actions: off } }, `${page.id}.${page.revision}`],
    [{ ...page, draft: { ...draft, packs: [] as string[] } }, `${page.id}.${page.revision}`],
  ];
  for (const [design, named] of pages) {
    const [, split] = gamesFor({ ...input, questions, page: design, policy: modePolicy });
    expect(split).toMatchObject({ state: "available", entry: 12_500_000n, action: "See Pack Split" });
    const query = new URL(split.href ?? "", "https://kasor.test").searchParams;
    expect(Object.fromEntries(query)).toEqual({ token: draft.mint, design: named, source: "button" });
  }
});
it("sells no Answer until the page is read, and none on mainnet", () => {
  for (const design of [undefined, "failed"] as const)
    expect(gamesFor({ ...input, questions, page: design, policy: modePolicy })[1].href).toBeUndefined();
  expect(gamesFor({ ...input, questions, page: null, network: "mainnet" })).toEqual([]);
});
it("points closed Games to the open Split", () => {
  const games = gamesFor({ ...input, policy: modePolicy, questions });
  expect(games.map((g) => g.action)).toEqual(["See Pack Split", "See Pack Split", "See Pack Split"]);
});

it("opens the Room itself with or without a Split", () => {
  for (const prices of [questions, []]) {
    const [room] = gamesFor({ ...input, questions: prices });
    expect(room).toMatchObject({ state: "available", action: "Start a room", href: input.policy.room.href });
  }
});
it("keeps live Rooms paused and reserves Waiting for held seats", () => {
  const [room] = gamesFor({ ...input, questions, policy: modePolicy });
  expect(room).toMatchObject({
    state: "paused",
    reason: "Mystery Pack Rooms are not open yet.",
    action: "See Pack Split",
  });
  const [waiting] = gamesFor({ ...input, policy: { ...modePolicy, room: { state: "waiting" } } });
  expect(waiting.reason).toContain("another Player");
});
it("does not promote Split from an unsupported Game", () => {
  const games = gamesFor({
    ...input,
    questions,
    policy: modePolicy,
    catalog: catalog.map((p) => (p.code === selected ? { ...p, price: 300 } : p)),
  });
  expect(games[2]).toMatchObject({ state: "unsupported", action: "Back to Packs" });
  expect(games[2].href).toBeUndefined();
});
it("only calls Split off or empty after the relevant answer arrives", () => {
  const split = (design: typeof page | null | undefined, prices?: typeof questions) =>
    gamesFor({ ...input, page: design, questions: prices, policy: modePolicy })[1];
  expect(split(undefined).reason).toContain("Checking");
  expect(split(null).reason).toContain("Checking");
  expect(split(page).reason).toContain("Checking");
  expect(split(page, []).reason).toContain("No Answers");
});

it("rejects a pair that cannot be paid for by two identical entries", () => {
  const [room] = gamesFor({
    ...input,
    catalog: catalog.map((p) => (p.code === selected ? { ...p, price: 25.000001 } : p)),
  });
  expect(room).toMatchObject({ state: "unsupported", reason: "This pair cannot be split evenly." });
  expect(room.entry).toBeUndefined();
  expect(room.href).toBeUndefined();
});

it("offers the cheapest new Answer", () => {
  const cheaper = { label: "Other", price: "2830000", odds: 0.5 };
  const [, split] = gamesFor({
    ...input,
    questions: [{ ...questions[0], answers: [questions[0].answers[0], cheaper] }],
  });
  expect(split).toMatchObject({ state: "available", entry: 2830000n });
});

it("shows every Game's entry, also where this server does not offer it, and never blames the page", () => {
  for (const design of [null, page]) {
    const policy = { ...modePolicy, split: "paused" } as const;
    const [, split, battle] = gamesFor({ ...input, page: design, questions, policy });
    expect(split).toMatchObject({ entry: 12_500_000n, entryFrom: true, label: "Not open yet" });
    expect(split.reason).not.toContain("page");
    expect(split.href).toBeUndefined();
    expect(battle.entry).toBe(25_000_000n);
  }
});
it("takes a Battle on every Pack up to $250 at any buyback rate, for the Pack's own price", () => {
  const policy = { ...input.policy, battle: { state: "available", href: "/battle" } } as const;
  const battle = (price: number, buybackPct = 100) =>
    gamesFor({
      ...input,
      policy,
      catalog: catalog.map((p) => (p.code === selected ? { ...p, price, buybackPct } : p)),
    })[2];
  for (const price of [25, 50, 100, 250])
    expect(battle(price)).toMatchObject({ state: "available", entry: BigInt(price) * 1_000_000n });
  for (const rate of [100, 90, 85]) expect(battle(50, rate).state).toBe("available");
  expect(battle(500)).toMatchObject({
    state: "unsupported",
    entry: 500_000_000n,
    reason: "Pack Battles use Packs up to $250.",
  });
});
