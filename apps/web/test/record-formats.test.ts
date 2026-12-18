import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, expect, test } from "vitest";
import { openCheckoutStore } from "@/server/checkout/store";
import { openPurchaseStore } from "@/server/purchases/store";
import formats from "@/server/record-formats.json";
import { openReferralStore } from "@/server/referrals/store";
import { openCommunity } from "@/server/tokenPack/community";

const dir = mkdtempSync(join(tmpdir(), "formats-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// The server reads record-formats.json from a kept release to decide whether that release can open today's
// records (docs/adr/0024). A migration added to a store without its number raised here would let an older
// release be put back on a file it cannot open.
test("record-formats.json names the format each store's own code creates", () => {
  const network = "devnet" as const;
  const at = (name: string) => join(dir, name);
  const checkout = openCheckoutStore({ file: at("checkout.sqlite"), network });
  const stores = [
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
    Object.keys(formats).map((name) => {
      const db = new DatabaseSync(at(name), { readOnly: true });
      try {
        return [name, Number(db.prepare("PRAGMA user_version").get()?.user_version)];
      } finally {
        db.close();
      }
    }),
  );
  expect(formats, "raise the file's number in src/server/record-formats.json with its migration").toEqual(
    created,
  );
  expect(Object.keys(formats).sort()).toEqual(
    ["checkout.sqlite", "checkout.sqlite.pages", "purchases.sqlite", "referrals.sqlite"].sort(),
  );
});
