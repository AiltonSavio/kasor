// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { battleFixture } from "@/app/dev/games/battleFixture";
import { roomFixture } from "@/app/dev/games/roomFixture";
import { fixtureCards, resultFixture } from "@/app/dev/results/resultFixture";
import { RoomPanel } from "@/components/tokens/RoomLobby";
import { ResultPanel } from "@/components/tokens/RoomResult";
import { cardDataRead } from "@/lib/data/cards";
import { newDataClient } from "@/lib/data/client";
import { packListRead } from "@/lib/data/packs";
import type { Pack } from "@/lib/packs";
import { TIERS } from "@/lib/rarity";
import type { CardDetails } from "@/server/cardData";
import { createRoot, type Root, withData } from "./helpers/dataRoot";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
let root: Root | undefined;
const host = document.createElement("div");
document.body.append(host);
async function show(node: React.ReactNode) {
  root = createRoot(host);
  await act(async () => root?.render(node));
}
afterEach(async () => {
  await act(async () => root?.unmount());
});

it.each([
  [roomFixture, "choosing", "Odds and refunds", "Your Entry back"],
  [roomFixture, "waiting-private", "Receipts and proof", "First Entry"],
  [roomFixture, "play-finished", "Receipts and proof", "$25 Pack bought"],
  [battleFixture, "choosing", "Odds and refunds", "A Card you win doesn’t arrive"],
  [battleFixture, "packs-bought", "Receipts and proof", "$25 Pack bought"],
  [battleFixture, "win", "Receipts and proof", "$25 Pack bought"],
] as const)("%o %s opens %s in a dialog and closes it again", async (fixtureOf, state, title, words) => {
  const fixture = fixtureOf(state);
  if (!fixture) throw new Error(state);
  await show(<RoomPanel {...fixture} />);
  const dialog = [...host.querySelectorAll("dialog")].find((d) => d.textContent?.includes(words));
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === title);
  expect(host.querySelector("details")).toBeNull();
  expect(dialog?.open).toBe(false);
  await act(async () => button?.click());
  expect(dialog?.open).toBe(true);
  expect(dialog?.querySelector("h2")?.textContent).toBe(title);
  await act(async () => dialog?.querySelector<HTMLButtonElement>(".dialog-x")?.click());
  expect(dialog?.open).toBe(false);
});
it("lights a Pack Battle in both tokens, an open Seat in none, and the end in the winner's", async () => {
  const lights = async (state: string) => {
    const fixture = battleFixture(state);
    if (!fixture) throw new Error(state);
    await show(<RoomPanel {...fixture} />);
    const lit = host.querySelector<HTMLElement>(".battle-lights");
    const sides = [...(lit?.querySelectorAll<HTMLElement>(".battle-glow") ?? [])].map((g) => g.dataset.side);
    await act(async () => root?.unmount());
    return [lit?.dataset.lead, ...sides];
  };
  expect(await lights("choosing")).toEqual(["both", "near"]);
  expect(await lights("packs-bought")).toEqual(["both", "near", "far"]);
  expect(await lights("win")).toEqual(["near", "near", "far"]);
  expect(await lights("loss")).toEqual(["far", "near", "far"]);
  expect(await lights("tie")).toEqual(["both", "near", "far"]);
  expect(await lights("none")).toEqual(["none"]);
});
it("lights the result in the rarity its Pack gives the Card, and in no colour until that is known", async () => {
  const result = resultFixture("you");
  if (!result) throw new Error("you");
  const client = newDataClient();
  for (const { address, fullName, image } of fixtureCards) {
    const details: CardDetails = { facts: [], fullName, imageUrl: image };
    client.setQueryData(cardDataRead(address).queryKey, details);
  }
  client.setQueryData(packListRead().queryKey, []);
  await show(withData(<ResultPanel result={result} />, client));
  const main = () => host.querySelector<HTMLElement>("main");
  expect(main()?.style.getPropertyValue("--tier")).toBe("");
  const tiers = [
    { key: "common", from: 20, to: 40 },
    { key: "rare", from: 40, to: 80 },
  ];
  const pack = { code: result.packs[1].code, tiers } as unknown as Pack;
  await act(async () => client.setQueryData(packListRead().queryKey, [pack]));
  expect(main()?.style.getPropertyValue("--tier")).toBe(TIERS.rare.colour);
});
