// What a Player reads when the phone's wallet, reached through Mobile Wallet Adapter, does not do what was asked. The
// adapter wraps the protocol's error in a plain Error (`new Error(message, { cause })`); its own words name websockets and
// ports, so none of them reaches the screen.
import { describe, expect, it } from "vitest";
import { checkoutError } from "../src/lib/checkout/offer";
import { describeError } from "../src/lib/errorWords";
import {
  DECLINED,
  NO_PHONE_WALLET,
  PHONE_WALLET_CLOSED,
  PHONE_WALLET_UNREACHABLE,
  WALLET_FAILED,
} from "../src/lib/rpcRetry";

function fromAdapter(name: string, code: string | number, message: string): Error {
  const inner = Object.assign(new Error(message), { name, code });
  return new Error(inner.message, { cause: inner });
}

describe("the phone's wallet", () => {
  it.each([
    [
      "refused the connection",
      fromAdapter("SolanaMobileWalletAdapterProtocolError", -1, "authorization request failed"),
    ],
    ["refused to sign", fromAdapter("SolanaMobileWalletAdapterProtocolError", -3, "transaction not signed")],
    [
      "was closed before it answered",
      fromAdapter(
        "SolanaMobileWalletAdapterError",
        "ERROR_ASSOCIATION_CANCELLED",
        "Wallet connection cancelled by user",
      ),
    ],
  ])("%s: reads as declined", (_name, error) => {
    expect(describeError(error)).toBe(DECLINED);
  });

  it("is not installed: says so", () => {
    const error = fromAdapter(
      "SolanaMobileWalletAdapterError",
      "ERROR_WALLET_NOT_FOUND",
      "Found no installed wallet that supports the mobile wallet protocol.",
    );
    expect(describeError(error)).toBe(NO_PHONE_WALLET);
  });

  it.each([
    [
      "the session never started",
      fromAdapter(
        "SolanaMobileWalletAdapterError",
        "ERROR_SESSION_ESTABLISHMENT_FAILED",
        "Failed to connect to the wallet websocket at ws://localhost:51229/solana-wallet.",
      ),
    ],
    [
      "the session dropped",
      fromAdapter(
        "SolanaMobileWalletAdapterError",
        "ERROR_SESSION_CLOSED",
        "The wallet session dropped unexpectedly (1006: ).",
      ),
    ],
    [
      "local network access is blocked",
      fromAdapter(
        "SolanaMobileWalletAdapterError",
        "ERROR_LOOPBACK_ACCESS_BLOCKED",
        "Local Network Access permission denied",
      ),
    ],
  ])("could not be reached (%s): one plain sentence, no websocket", (_name, error) => {
    expect(describeError(error)).toBe(PHONE_WALLET_UNREACHABLE);
  });

  // Ailton's Seeker, 2026-12-18: Rip pressed, the wallet app shut its session, and the toast read
  // "The wallet session closed before a response was received (1001: WS server shutting down)."
  const CLOSED = "The wallet session closed before a response was received (1001: WS server shutting down).";

  it.each([
    ["wrapped by the adapter", fromAdapter("SolanaMobileWalletAdapterError", "ERROR_SESSION_CLOSED", CLOSED)],
    [
      "thrown as it is",
      Object.assign(new Error(CLOSED), {
        name: "SolanaMobileWalletAdapterError",
        code: "ERROR_SESSION_CLOSED",
      }),
    ],
  ])("closed before it answered (%s): says so, and that nothing was sent", (_name, error) => {
    expect(describeError(error)).toBe(PHONE_WALLET_CLOSED);
    expect(checkoutError(error)).toBe(PHONE_WALLET_CLOSED);
    expect(PHONE_WALLET_CLOSED).not.toMatch(/1001|WS server|[()]/);
  });
});

describe("a wallet library's own error", () => {
  it.each([
    Object.assign(new Error("Unexpected error (code -32603: internal)"), {
      name: "WalletSignTransactionError",
    }),
    Object.assign(new Error("ws://localhost:51229 refused"), {
      name: "SolanaMobileWalletAdapterProtocolError",
      code: -99,
    }),
    new Error("wrapped", {
      cause: Object.assign(new Error("feature solana:signTransaction missing"), {
        name: "WalletStandardError",
      }),
    }),
  ])("never reaches the screen as written: %s", (error) => {
    expect(describeError(error)).toBe(WALLET_FAILED);
  });

  it("leaves the app's own words alone", () => {
    expect(describeError(new Error("The Pack or its terms changed. Review them before paying again."))).toBe(
      "The Pack or its terms changed. Review them before paying again.",
    );
  });
});
