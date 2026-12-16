import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { pendingIssues } from "../scripts/checkout-pending";
import { ANA, FROG, publicWorld, T0 } from "./helpers/checkout";
import { loadMainCheckout } from "./helpers/lastReaderBeforeStamp";

it("lists only pending issued transactions in a live checkout file without changing its contents", () => {
  const { dir, depsOf } = publicWorld();
  const { store } = depsOf();
  const file = join(dir, "checkout.sqlite");
  const open = (id: string) =>
    store.openPublic(
      { id, wallet: ANA, destination: FROG, source: "direct", packs: [], secretHash: "hash" },
      T0,
    );
  const issue = { issuedAt: T0, messageHash: "hash", inAmount: 31000000n, minOut: 10n, validUntil: 100n };
  const pending = { signature: "sale", validUntil: 100n, bytes: "signed" };
  for (const id of ["sale", "unsigned", "combined"]) {
    const s = open(id);
    expect(
      store.issueSaleSwap(
        s,
        {
          ...issue,
          sale: { quoteExpiresAt: T0 / 1000 + 60, ...(id === "combined" ? {} : { usdcOnly: true as const }) },
        },
        T0,
      ),
    ).toBe(true);
    if (id !== "unsigned")
      expect(store.saleSwapSent(store.get(id) ?? expect.fail(), { ...pending, signature: id }, T0)).toBe(
        true,
      );
  }
  expect(store.saleReported(open("reported"), { ...pending, signature: "reported", bytes: null }, T0)).toBe(
    true,
  );
  expect(store.end(open("swap"), "sold", T0, { signature: "sold", amount: 31000000n, slot: 1n })).toBe(true);
  expect(store.issueSwap(store.get("swap") ?? expect.fail(), issue, T0)).toBe(true);
  expect(store.swapSent(store.get("swap") ?? expect.fail(), { ...pending, signature: "swap" }, T0)).toBe(
    true,
  );
  const snapshot = () => [file, `${file}-wal`].map((name) => readFileSync(name));
  const before = snapshot();
  expect(pendingIssues(file)).toEqual([
    { session: "combined", kind: "sale-with-swap", signature: "combined" },
    { session: "sale", kind: "sale", signature: "sale" },
    { session: "swap", kind: "swap", signature: "swap" },
  ]);
  expect(snapshot()).toEqual(before);
  store.close();
  const missing = join(dir, "missing.sqlite");
  expect(() => pendingIssues(missing)).toThrow();
  expect(existsSync(missing)).toBe(false);
});

it("lists a pending App sale and clears it when the sale settles", () => {
  const { dir, depsOf } = publicWorld();
  const { store } = depsOf();
  const file = join(dir, "checkout.sqlite");
  const app = store.open(
    {
      id: "ana",
      app: "ben",
      reference: null,
      returnUrl: "https://app.test",
      packs: [],
      depositToken: FROG,
    },
    T0,
  );
  expect(store.saleReported(app, { signature: "sale", validUntil: null, bytes: null }, T0)).toBe(true);
  expect(pendingIssues(file)).toEqual([{ session: "ana", kind: "reported-app-sale", signature: "sale" }]);
  expect(
    store.end(store.get("ana") ?? expect.fail(), "sold", T0, {
      signature: "sale",
      amount: 31000000n,
      slot: 1n,
    }),
  ).toBe(true);
  expect(pendingIssues(file)).toEqual([]);
  store.close();
});

it("reads main's v6 without migrating and refuses a future version instead of reporting clearance", () => {
  const { dir } = publicWorld();
  const file = join(dir, "main.sqlite");
  loadMainCheckout(file);
  const before = readFileSync(file);
  expect(pendingIssues(file)).toContainEqual(expect.objectContaining({ signature: "pending" }));
  expect(readFileSync(file).equals(before)).toBe(true);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA user_version = 8");
  db.close();
  expect(() => pendingIssues(file)).toThrow(/schema 8/);
});
