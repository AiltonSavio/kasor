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
  ["choosing", "Odds and refunds", "Your Entry back"],
  ["waiting-private", "Receipts and proof", "First Entry"],
  ["play-finished", "Receipts and proof", "$25 Pack bought"],
])("%s opens %s in a dialog and closes it again", async (state, title, words) => {
  const fixture = roomFixture(state);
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
it("leaves a Pack Battle's screens as they are", async () => {
  const fixture = battleFixture("choosing");
  if (!fixture) throw new Error("choosing");
  await show(<RoomPanel {...fixture} />);
  expect(host.querySelector("details.battle-refunds")).not.toBeNull();
  expect(host.querySelector(".room-lit")).toBeNull();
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
