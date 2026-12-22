import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import { gameSaleId, keepSaleSecret } from "@/lib/games/saleSecret";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
afterEach(() => vi.unstubAllGlobals());

it("keeps one secret for both of a room's Cards, sends only its hash, and sends the same one again", async () => {
  const hash = await keepSaleSecret("room-1");
  const [first, second] = await Promise.all([gameSaleId("room-1", 0), gameSaleId("room-1", 1)]);
  const secret = checkoutSecrets.of(first) ?? "";
  expect(first).not.toBe(second);
  expect(first).toMatch(/^[0-9a-f]{32}$/);
  expect(secret).toMatch(/^[0-9a-f]{64}$/);
  expect(checkoutSecrets.of(second)).toBe(secret);
  expect(hash).toBe(sha256(secret));
  expect(await keepSaleSecret("room-1")).toBe(hash);
  expect(await keepSaleSecret("room-2")).not.toBe(hash);
});

it("lets the payment go on where the browser cannot hash", async () => {
  vi.stubGlobal("crypto", {});
  expect(await keepSaleSecret("room-3")).toBeUndefined();
});
