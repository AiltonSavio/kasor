import { expect, it } from "vitest";
import { studioDesign } from "@/app/dev/creator-fixtures";
import { gamesFor, gamesLine, modePolicy } from "@/lib/games/availability";
import { tabOf } from "@/lib/navigation";
import type { Pack } from "@/lib/packs";
import { gamesPath, parseRoute } from "@/lib/routes";
import home from "./fixtures/home/packs.json";

const catalog = home.packs as Pack[];
const selected = "eionepiece_25";
const page = { ...studioDesign, draft: { ...studioDesign.draft, packs: [selected, "eionepiece_50"] } };
const input = {
  page,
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
  expect(gamesLine(games)).toBe("Multiplayer games from 12.50 test USDC");
  expect(games[1]).toMatchObject({
    state: "available",
    entryFrom: true,
    href: `/packs/eionepiece_25/split?token=${page.draft.mint}&design=legacy.1&source=button`,
  });
  expect(games[2].state).toBe("paused");
});
it("offers the qualified pair alone with either Pack selected", () => {
  for (const code of [selected, "eionepiece_50"])
    expect(gamesLine(gamesFor({ ...input, selected: code, questions: [] }))).toBe(
      "Multiplayer games from 37.50 test USDC",
    );
});
it("does not substitute Fair Wind or a repriced Trade Wind", () => {
  for (const packs of [
    catalog.filter((p) => p.code !== "eionepiece_50"),
    catalog.map((p) => (p.code === "eionepiece_50" ? { ...p, price: 51 } : p)),
  ])
    expect(gamesLine(gamesFor({ ...input, catalog: packs }))).toBe("Multiplayer games");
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
it("changes the selection without carrying the Room to another Pack", () => {
  expect(gamesFor({ ...input, selected: "onepiece_50" })[0].state).toBe("unsupported");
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
  "never quotes a %s seat on the entry card",
  (state) => {
    const games = gamesFor({ ...input, questions, policy: { ...modePolicy, split: state } });
    expect(games[1]).toMatchObject({ state, action: "Back to Packs" });
    expect(gamesLine(games)).toBe("Multiplayer games");
    expect(games[1].href).toBeUndefined();
  },
);
it("does not sell Answers on unclaimed, disabled or unlisted pages", () => {
  for (const design of [
    undefined,
    { ...page, draft: { ...page.draft, actions: undefined } },
    { ...page, draft: { ...page.draft, packs: [] } },
  ]) {
    const games = gamesFor({ ...input, questions, page: design, policy: modePolicy });
    expect(gamesLine(games)).toBe("Multiplayer games");
    expect(games[1].href).toBeUndefined();
    expect(games.every((g) => g.action === "Back to Packs")).toBe(true);
  }
});
it("points closed Games to the open Split and suggests a different Pack only for a matching pair", () => {
  const games = gamesFor({ ...input, policy: modePolicy, questions });
  expect(games.map((g) => g.action)).toEqual(["See Pack Split", "See Pack Split", "See Pack Split"]);
  expect(gamesFor({ ...input, selected: "onepiece_50", page: undefined })[0].action).toBe("Change Pack");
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
  const games = gamesFor({ ...input, selected: "eionepiece_50", questions, policy: modePolicy });
  expect(games[2]).toMatchObject({ state: "unsupported", action: "Back to Packs" });
  expect(games[2].href).toBeUndefined();
});
it("only calls Split off or empty after the relevant answer arrives", () => {
  const split = (design: typeof page | null | undefined, prices?: typeof questions) =>
    gamesFor({ ...input, page: design, questions: prices, policy: modePolicy })[1];
  expect(split(undefined).reason).toContain("Checking");
  expect(split(null).reason).toContain("has not turned on");
  expect(split(page).reason).toContain("Checking");
  expect(split(page, []).reason).toContain("No Answers");
});
