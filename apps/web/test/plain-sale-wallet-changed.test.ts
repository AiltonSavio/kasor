import { afterEach, expect, it, vi } from "vitest";
import { describeError } from "../src/lib/errorWords";
import { submitSigned } from "../src/lib/flow";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("says the wallet changed a plain sale when Kasor refuses it for that, not that the vault failed", async () => {
  const words =
    "Your wallet changed this sale before signing it, so Kasor did not send it. Nothing was sold.";
  vi.stubGlobal("window", {});
  vi.stubGlobal("fetch", async () =>
    Response.json({ code: "WALLET_CHANGED", error: words }, { status: 400 }),
  );
  const refused = await submitSigned(new Uint8Array(1)).catch((error: unknown) => error);
  expect(describeError(refused)).toBe(words);
});
