import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, expect, test } from "vitest";
import { openBoard } from "@/server/board";
import { openCheckoutStore } from "@/server/checkout/store";
import { openPurchaseStore } from "@/server/purchases/store";
import schemas from "@/server/record-schemas.json";
import { openReferralStore } from "@/server/referrals/store";
import { openMatching } from "@/server/rooms/matching";
import { openFundedRooms } from "@/server/rooms/records";
import { openCommunity } from "@/server/tokenPack/community";

const dir = mkdtempSync(join(tmpdir(), "schemas-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// The server reads record-schemas.json from a kept release to decide whether that release can open today's
// records (docs/adr/0024). A migration added to a store without its number raised here would let an older
// release be put back on a file it cannot open.
test("record-schemas.json names the schema version each store's own code creates", () => {
  const network = "devnet" as const;
  const at = (name: string) => join(dir, name);
  const checkout = openCheckoutStore({ file: at("checkout.sqlite"), network });
  const stores = [
    openBoard({ file: at("board.sqlite"), network, now: () => 0 }),
    openFundedRooms({ file: at("funded-rooms.sqlite"), network, now: Date.now }),
    openMatching({
      file: at("rooms.sqlite"),
      network,
      now: Date.now,
      randomBytes,
      identity: async () => true,
      catalog: async () => [],
    }),
    openPurchaseStore({ file: at("purchases.sqlite"), network }),
    openReferralStore({ file: at("referrals.sqlite"), network }),
    openCommunity({
      file: at("checkout.sqlite.pages"),
      network,
      store: checkout,
      now: () => 0,
      origins: ["https://kasor.test"],
      delivered: () => undefined,
      earnedBy: async () => 0n,
    }),
    checkout,
  ];
  for (const store of stores) store.close();
  const created = Object.fromEntries(
    Object.keys(schemas).map((name) => {
      const db = new DatabaseSync(at(name), { readOnly: true });
      try {
        return [name, Number(db.prepare("PRAGMA user_version").get()?.user_version)];
      } finally {
        db.close();
      }
    }),
  );
  expect(schemas, "raise the file's number in src/server/record-schemas.json with its migration").toEqual(
    created,
  );
  expect(Object.keys(schemas).sort()).toEqual(
    [
      "board.sqlite",
      "checkout.sqlite",
      "checkout.sqlite.pages",
      "funded-rooms.sqlite",
      "purchases.sqlite",
      "referrals.sqlite",
      "rooms.sqlite",
    ].sort(),
  );
});
test("even an empty rooms file rejects another network and reopens on its own", () => {
  const options = {
    file: join(dir, "empty-rooms.sqlite"),
    now: Date.now,
    randomBytes,
    identity: async () => true,
    catalog: async () => [],
  };
  openMatching({ ...options, network: "devnet" }).close();
  expect(() => openMatching({ ...options, network: "mainnet" })).toThrow("holds devnet rows");
  openMatching({ ...options, network: "devnet" }).close();
});
