import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { checkoutRoutes, handleCheckout } from "@/server/checkout/runtime";

const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const KEY = Symbol.for("kasor.checkout");
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "no-token-pages-"));
  // A checkout with no TOKEN_PACK_ORIGIN: the site keeps no token pages. `handleCheckout` reads this running checkout.
  expect(checkoutRoutes({ CHECKOUT_DB_FILE: join(dir, "checkout.sqlite"), NODE_ENV: "test" })).toHaveProperty(
    "routes",
  );
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, KEY);
  rmSync(dir, { recursive: true, force: true });
});

const pages = (query: string, method = "GET") =>
  handleCheckout(new Request(`http://kasor.test/api/checkout/pages?${query}`, { method }));

test("a site that keeps no token pages answers a token's page read with no page, not a 404", async () => {
  const answer = await pages(`mint=${MINT}`);
  expect(answer.status).toBe(200);
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(await answer.json()).toBeNull();
});

test("only the plain mint read gets the empty answer", async () => {
  for (const [query, method] of [
    [`mint=${MINT}&social=1`, "GET"],
    ["id=0123456789abcdef0123456789abcdef", "GET"],
    [`mint=${MINT}`, "POST"],
  ]) {
    const answer = await pages(query, method);
    expect(answer.status, `${method} ?${query}`).not.toBe(200);
  }
});
