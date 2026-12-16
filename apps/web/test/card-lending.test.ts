import { readFileSync } from "node:fs";
import { checkCard } from "@kasor/service";
import { afterEach, expect, it, vi } from "vitest";
import { LEGACY_METADATA, LEGACY_MINT, LEGACY_MINT_ACCOUNT } from "../../service/test/legacy-fixtures";
import {
  CARD,
  COLLECTION,
  collectionAccount,
  fakeChain,
  OPEN_GATES,
  world,
} from "../../service/test/support";
import { PLAIN } from "../src/lib/attestMessages";
import { chainCardReaders } from "../src/lib/cardInfo";
import { parseCapabilities } from "../src/lib/data/capabilities";
import { cardLendingRead, offerForCard } from "../src/lib/data/cardLending";
import { cardInfoRead } from "../src/lib/data/cards";
import { newDataClient } from "../src/lib/data/client";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("checks a resumed Deposit without an amount, including the Player and collection", async () => {
  const w = await world();
  const check = (player = w.player.address) =>
    checkCard({ card: CARD, player }, { ...OPEN_GATES, chain: fakeChain(w.state), attestor: w.attestor });
  expect(await check()).toEqual({ ok: true, standard: "core" });
  expect(await check(w.attestor.address)).toMatchObject({ ok: false, reason: "not-the-loans-player" });
  w.state.accounts.set(COLLECTION, collectionAccount(true));
  expect(await check()).toMatchObject({ ok: false, reason: "card-encumbered" });
  w.state.failWith = new Error("offline");
  expect(await check()).toMatchObject({ ok: false, reason: "chain-unreachable" });
});
it("shares a verdict for 30 seconds only for this wallet and Card", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const client = newDataClient();
  const ask = vi.fn(async () => Response.json({ ok: true, standard: "core" }));
  vi.stubGlobal("fetch", ask);
  const read = cardLendingRead(CARD, "ana");
  expect(read.staleTime).toBe(30000);
  await client.fetchQuery(read);
  await client.fetchQuery(read);
  await client.fetchQuery(cardLendingRead(CARD, "ben"));
  await client.fetchQuery(cardLendingRead(COLLECTION, "ana"));
  expect(ask).toHaveBeenCalledTimes(3);
  vi.setSystemTime(Date.now() + 30001);
  await client.fetchQuery(read);
  expect(ask).toHaveBeenCalledTimes(4);
  client.clear();
});
it("requires both a Card verdict and explicit lending for pNFTs, and keeps the reason", () => {
  const yes = { ok: true, standard: "pnft" } as const;
  const caps = parseCapabilities({ borrowing: true, pnft: true });
  expect(offerForCard(yes, caps).ok).toBe(true);
  for (const pnft of [false, undefined, "yes"])
    expect(offerForCard(yes, parseCapabilities({ borrowing: true, pnft })).ok).toBe(false);
  expect(offerForCard(undefined, caps).ok).toBe(false);
  expect(offerForCard(yes, undefined).ok).toBe(false);
  expect(offerForCard({ ok: false, reason: "card-encumbered" }, caps)).toEqual({
    ok: false,
    message: PLAIN["card-encumbered"],
  });
});

it.each(["legacy", "compressed"] as const)(
  "keeps the %s record independent across a change in lending",
  async (standard) => {
    const client = newDataClient();
    const asset = JSON.parse(
      readFileSync(
        new URL("../../../programs/kasor/tests/fixtures/cnft/das_get_asset.json", import.meta.url),
        "utf8",
      ),
    ).result;
    const card = standard === "legacy" ? LEGACY_MINT : String(asset.id);
    vi.spyOn(chainCardReaders, "account").mockResolvedValue(
      standard === "legacy" ? LEGACY_MINT_ACCOUNT : null,
    );
    vi.spyOn(chainCardReaders, "metadata").mockResolvedValue(LEGACY_METADATA.data);
    vi.spyOn(chainCardReaders, "holder").mockResolvedValue(COLLECTION);
    vi.spyOn(chainCardReaders, "compressedAsset").mockResolvedValue(asset);
    vi.spyOn(chainCardReaders, "kept").mockReturnValue("picture");
    const read = cardInfoRead(card, COLLECTION);
    const ask = vi.fn(async () => Response.json({ ok: true, standard }));
    vi.stubGlobal("fetch", ask);
    const record = await client.fetchQuery(read);
    expect(record).toMatchObject({ standard, borrowable: true });
    expect(ask).not.toHaveBeenCalled();
    const live = cardLendingRead(card, COLLECTION);
    const caps = parseCapabilities({ borrowing: true, [standard]: true });
    expect(offerForCard(await client.fetchQuery(live), caps).ok).toBe(true);
    ask.mockResolvedValue(Response.json({ ok: false, reason: "card-encumbered" }));
    expect(offerForCard(await client.fetchQuery({ ...live, staleTime: 0 }), caps).ok).toBe(false);
    expect(await client.fetchQuery(read)).toBe(record);
    expect(chainCardReaders.account).toHaveBeenCalledTimes(1);
    client.clear();
  },
);
