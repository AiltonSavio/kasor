// What a Player reads when the phone's wallet, reached through Mobile Wallet Adapter, does not do what was asked. The
// adapter wraps the protocol's error in a plain Error (`new Error(message, { cause })`); its own words name websockets and
// ports, so none of them reaches the screen.
import { describe, expect, it } from "vitest";
import { describeError } from "../src/lib/flow";
import { DECLINED, NO_PHONE_WALLET, PHONE_WALLET_UNREACHABLE } from "../src/lib/rpcRetry";

/** An error the way the adapter hands it to the app: the library's error, wrapped. */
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
});
