// Seeker, 2026-11-29: the pack page printed the browser's own "Failed to fetch" in red over the pack. A request that never
// reached any server (the phone's link to the dev server dropped, a tunnel, airplane mode) throws the browser's TypeError;
// a Player reads one plain sentence instead, whichever screen caught it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CcError } from "../src/lib/cc";
import { COLLECTOR_TROUBLE, describeError, describeFundsError, TOO_MANY } from "../src/lib/flow";
import {
  CONNECTION_LOST,
  DECLINED,
  FUNDS_LOST,
  GENERIC_FAILURE,
  NETWORK_BUSY,
  ON_CHAIN_FAILURE,
  SEND_LOST,
  SendMaybeLanded,
} from "../src/lib/rpcRetry";

describe("a request that never arrived reads as a plain sentence", () => {
  it.each([
    ["Chromium", "Failed to fetch"],
    ["Safari", "Load failed"],
    ["Firefox", "NetworkError when attempting to fetch resource."],
    ["Node", "fetch failed"],
    ["React Native", "Network request failed"],
  ])("%s: %s", (_browser, raw) => {
    const words = describeError(new TypeError(raw));
    expect(words).toBe(CONNECTION_LOST);
    expect(words).not.toMatch(/fetch|Load failed|NetworkError/i);
  });

  it("also when a library wrapped it", () => {
    const wrapped = new Error("RPC request failed", { cause: new TypeError("Failed to fetch") });
    expect(describeError(wrapped)).toBe(CONNECTION_LOST);
  });

  it("leaves the app's own sentences alone", () => {
    expect(describeError(new Error("This Pokémon Pack just sold out."))).toBe(
      "This Pokémon Pack just sold out.",
    );
  });
});

describe("a request that timed out", () => {
  it("reads as a lost connection", () => {
    expect(describeError(new DOMException("signal timed out", "TimeoutError"))).toBe(CONNECTION_LOST);
  });
});

describe("a send whose answer was lost after it left", () => {
  it("tells the Player to look before trying again", () => {
    const words = describeError(new SendMaybeLanded(new TypeError("Failed to fetch")));
    expect(words).toBe(SEND_LOST);
    expect(words).toMatch(/Your Cards/);
  });

  it("is a different sentence on the funds buttons, where the balance is what may have changed", () => {
    expect(describeFundsError(new SendMaybeLanded())).toBe(FUNDS_LOST);
    expect(describeFundsError(new TypeError("Failed to fetch"))).toBe(CONNECTION_LOST);
  });

  it("is not claimed for a connection that dropped before anything was sent", () => {
    expect(describeError(new TypeError("Failed to fetch"))).toBe(CONNECTION_LOST);
    expect(describeError(new TypeError("Failed to fetch"))).not.toMatch(/Your Cards/);
  });

  it("is what sendAndConfirm throws when the RPC cannot be reached after the transaction left", async () => {
    const { sendAndConfirm } = await import("../src/lib/chain");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(sendAndConfirm(new Uint8Array([1]))).rejects.toBeInstanceOf(SendMaybeLanded);
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("which of sendAndConfirm's two calls failed (ticket 77)", () => {
  /** An RPC that answers 502 to `failing` and a plausible answer to anything else. */
  const rpcFailing = (failing: string) =>
    vi.fn(async (_url: string, init: { body: string }) => {
      const { method, id } = JSON.parse(init.body) as { method: string; id: number };
      if (method === failing) return new Response("Bad Gateway", { status: 502 });
      return Response.json({ jsonrpc: "2.0", id, result: method === "getBlockHeight" ? 100 : "sig" });
    });

  it("a failed block height read sent nothing: NotSent, with the read's own words", async () => {
    const { sendAndConfirm, NotSent } = await import("../src/lib/chain");
    vi.stubGlobal("fetch", rpcFailing("getBlockHeight"));
    const failure = await sendAndConfirm(new Uint8Array([1]), 200n).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(NotSent);
    // the Player reads the app's sentence for a busy network, never the HTTP status
    expect(describeError(failure)).toBe(NETWORK_BUSY);
  });

  it("a failed send is never NotSent: the transaction may have left", async () => {
    const { sendAndConfirm, NotSent } = await import("../src/lib/chain");
    vi.stubGlobal("fetch", rpcFailing("sendTransaction"));
    const failure = await sendAndConfirm(new Uint8Array([1]), 200n).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(NotSent);
  });
});

describe("a wallet that was declined", () => {
  it.each([
    ["a closed prompt (AbortError)", new DOMException("The operation was aborted.", "AbortError")],
    ["a wallet's own words", new Error("User rejected the request.")],
    ["wallet-standard words", new Error("Transaction was rejected by the user")],
    ["a code 4001", Object.assign(new Error("denied"), { code: 4001 })],
  ])("%s reads as declined, not as a lost connection", (_name, error) => {
    expect(describeError(error)).toBe(DECLINED);
  });
});

describe("Collector Crypt's developer strings are never read out", () => {
  it.each([
    "generatePack failed",
    "submitTransaction failed",
    "submitTransaction returned no signature",
    "Unexpected openPack response",
    "openPack returned no Card",
    "buyback returned no transaction",
  ])("%s", (message) => {
    expect(describeError(new CcError(message, 502))).toBe(COLLECTOR_TROUBLE);
  });

  it("but a sentence of theirs for the Player stays", () => {
    expect(describeError(new CcError("Not enough USDC in the wallet", 400))).toBe(
      "Not enough USDC in the wallet",
    );
  });
});

describe("a transaction the chain refused", () => {
  it("does not show the chain's JSON", async () => {
    const { waitForConfirmation } = await import("../src/lib/chain");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = await waitForConfirmation(
      {
        status: async () => ({ status: "refused", err: { InstructionError: [0, { Custom: 6001 }] } }),
        blockHeight: async () => 1n,
        sleep: async () => undefined,
      },
      { signature: "SIG" },
    ).catch((e) => e);
    expect(describeError(error)).toBe(ON_CHAIN_FAILURE);
    expect(describeError(error)).not.toMatch(/[{}]|InstructionError|Custom/);
    log.mockRestore();
  });
});

describe("an error the app did not write is never read out", () => {
  it.each([
    ["a platform TypeError", new TypeError("Cannot read properties of undefined (reading 'x')")],
    ["a SyntaxError", new SyntaxError("Unexpected token < in JSON at position 0")],
    ["a RangeError", new RangeError("Invalid array length")],
  ])("%s reads as the generic sentence, and the raw error goes to the console", (_name, error) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(describeError(error)).toBe(GENERIC_FAILURE);
    expect(log).toHaveBeenCalledWith(error);
    log.mockRestore();
  });

  it("and so is a thrown string", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(describeError("boom")).toBe(GENERIC_FAILURE);
    log.mockRestore();
  });
});

describe("Collector Crypt's own words", () => {
  it("are never read out: the Player gets one sentence and the raw text goes to the console", async () => {
    const { checkBody } = await import("../src/lib/cc");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = (() => {
      try {
        checkBody(400, { error: "ERR_PACK_STATE_7: ledger mismatch for memo abc" }, "openPack");
      } catch (e) {
        return e;
      }
    })();
    expect(describeError(error)).toBe(COLLECTOR_TROUBLE);
    expect(log).toHaveBeenCalledWith("ERR_PACK_STATE_7: ledger mismatch for memo abc");
    log.mockRestore();
  });

  it("a server that turned the request away for being too many reads as that", () => {
    expect(
      describeError(
        new CcError("Too many requests. Please wait 40 seconds and try again.", 429, undefined, true),
      ),
    ).toBe(TOO_MANY);
  });
});
