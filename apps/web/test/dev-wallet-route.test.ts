import { describe, expect, it } from "vitest";
import { GET } from "../src/app/api/dev-wallet/route";

describe("the dev wallet route when no throwaway key is configured", () => {
  it("answers 200 with no address, not a 404 the browser logs as a console error", async () => {
    const saved = process.env.DEV_WALLET_KEYPAIR;
    process.env.DEV_WALLET_KEYPAIR = undefined as unknown as string;
    delete process.env.DEV_WALLET_KEYPAIR;
    try {
      const res = await GET();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ address: null });
    } finally {
      if (saved !== undefined) process.env.DEV_WALLET_KEYPAIR = saved;
    }
  });
});
