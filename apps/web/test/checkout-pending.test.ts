import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { pendingIssues } from "../scripts/checkout-pending";
import { ANA, FROG, publicWorld, T0 } from "./helpers/checkout";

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

it("flags a sold App session awaiting a possible swap report, even after claim", () => {
  const { dir, depsOf } = publicWorld();
  const { store } = depsOf();
  for (const id of ["waiting", "usdc", "converted", "rehearsed"]) {
    const app = store.open(
      {
        id,
        app: "ben",
        reference: null,
        returnUrl: "https://app.test",
        packs: [],
        alwaysSell: false,
        depositToken: id === "usdc" ? null : FROG,
      },
      T0,
    );
    expect(
      store.end(app, "sold", T0, {
        signature: id,
        amount: 31000000n,
        slot: 1n,
        forToken: id === "rehearsed",
      }),
    ).toBe(true);
    const sold = store.get(id) ?? expect.fail();
    if (id === "converted")
      expect(
        store.swapped(sold, { signature: "converted-swap", mint: FROG, amount: 10n, decimals: 6 }, T0),
      ).toBe(true);
    if (sold.kind !== "app") expect.fail();
    if (id === "waiting") expect(store.claim(sold, T0)).toBe(true);
    if (id === "rehearsed")
      expect(
        store.resolveRehearsal(sold, { mint: FROG, amount: "10", decimals: 6, rehearsed: true }, T0),
      ).toBe(true);
  }
  expect(pendingIssues(join(dir, "checkout.sqlite"))).toEqual([
    { session: "waiting", kind: "possible-swap-report", signature: null },
  ]);
  store.close();
});
