import { describe, expect, it } from "vitest";
import { plainAttestMessage } from "../src/lib/attestMessages";
import { tokenAccountAmount } from "../src/lib/chain";
import { formatUsdc } from "../src/lib/money";

function tokenAccount(amount: bigint): Uint8Array {
  const data = new Uint8Array(165);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  return data;
}

describe("the Claim reader", () => {
  it("reads the amount of a token account", () => {
    expect(tokenAccountAmount(tokenAccount(20_700_000n))).toBe(20_700_000n);
    expect(tokenAccountAmount(tokenAccount(0n))).toBe(0n);
  });
  it("refuses data that is not a token account", () => {
    expect(() => tokenAccountAmount(new Uint8Array(10))).toThrow();
  });
  it("shows the amount on the Collect button: $20.70, cents kept, never rounded up", () => {
    expect(formatUsdc(tokenAccountAmount(tokenAccount(20_700_000n)))).toBe("$20.70");
    expect(formatUsdc(tokenAccountAmount(tokenAccount(20_709_999n)))).toBe("$20.70");
  });
});

describe("plainAttestMessage", () => {
  it("gives a plain sentence for each reason the service names", () => {
    const reasons = [
      "loan-not-found",
      "loan-already-drawn",
      "not-the-loans-player",
      "paused",
      "card-not-in-custody",
      "player-usdc-account-missing",
      "no-buyback",
      "quote-expired",
      "quote-does-not-match",
      "window-ended",
      "window-too-far",
      "too-little-time-left",
      "attestor-not-configured",
      "invalid-request",
      "not-the-configured-attestor",
      "below-smallest-draw",
      "above-share-limit",
      "above-loan-cap",
      "above-total-cap",
      "collector-crypt-unreachable",
      "chain-unreachable",
    ];
    for (const reason of reasons) {
      const text = plainAttestMessage({ ok: false, kind: "refused", reason, message: "RAW" });
      expect(text).not.toBe("RAW");
      expect(text).not.toMatch(/-/);
    }
  });
  it("keeps the service's message for a reason it does not know (a reason added later)", () => {
    expect(
      plainAttestMessage({
        ok: false,
        kind: "refused",
        reason: "some-new-reason",
        message: "Draw is above 75%.",
      }),
    ).toBe("Draw is above 75%.");
  });
});
