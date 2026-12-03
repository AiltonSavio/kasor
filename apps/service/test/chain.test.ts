import {
  getForfeitedEventEncoder,
  getLoanEncoder,
  getReclaimedEventEncoder,
  getSettledEventEncoder,
  LOAN_DISCRIMINATOR,
  LoanState,
  STANDARD_CORE,
  STANDARD_PNFT,
} from "@kasor/sdk";
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { exitFromHistory, exitFromLogs, LOAN_STATE_OFFSET, programErrorName } from "../src/chain";
import { loanFor } from "./support";

describe("finding open Loans", () => {
  it("filters on the discriminator and on the state byte, at the offsets the Loan layout has", () => {
    const player = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
    const drawn = getLoanEncoder().encode({ ...loanFor(player, { state: LoanState.Drawn }) });
    const deposited = getLoanEncoder().encode({ ...loanFor(player, { state: LoanState.Deposited }) });
    expect(drawn[LOAN_STATE_OFFSET]).toBe(1);
    expect(deposited[LOAN_STATE_OFFSET]).toBe(0);
    expect(Array.from(drawn.slice(0, 8))).toEqual(Array.from(LOAN_DISCRIMINATOR));
  });
});

describe("naming a failed transaction's program error", () => {
  it("reads Anchor's error name from the logs", () => {
    const error = {
      context: {
        logs: [
          "Program DApmD54m... invoke [1]",
          "Program log: AnchorError thrown in programs/kasor/src/instructions/settle.rs:112. Error Code: LoanNotDrawn. Error Number: 6038. Error Message: The Loan has not been drawn.",
        ],
      },
    };
    expect(programErrorName(error)).toBe("LoanNotDrawn");
  });

  it("falls back to the custom error code", () => {
    expect(programErrorName({ InstructionError: [2, { Custom: 6038 }] })).toBe("custom-error-6038");
    expect(programErrorName(new Error("custom program error: 0x1796"))).toBe("custom-error-6038");
  });

  it("tells Collector Crypt's refusals apart by the name in the logs", () => {
    for (const name of ["QuoteExpired", "InsufficientFloat", "WrongTreasury"]) {
      const error = {
        context: {
          logs: [`Program log: AnchorError thrown in cc_buyback. Error Code: ${name}. Error Number: 6003.`],
        },
      };
      expect(programErrorName(error)).toBe(name);
    }
  });

  it("names nothing for an error that is not the program's", () => {
    expect(programErrorName(new Error("blockhash not found"))).toBeUndefined();
  });
});

describe("reading how a Loan ended from a transaction's logs", () => {
  const who = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
  const line = (bytes: ArrayLike<number>) => `Program data: ${Buffer.from(bytes).toString("base64")}`;

  it("finds a forfeiture with its principal and the receipt amounts", () => {
    const event = getForfeitedEventEncoder().encode({
      loanNumber: 5n,
      card: who,
      player: who,
      caller: who,
      treasury: who,
      principal: 20_000_000n,
      fee: 200_000n,
      receiptBalance: 3_000n,
      receiptSwept: 2_000n,
    });
    expect(exitFromLogs("SIG", ["Program log: x", line(event)], 5n)).toEqual({
      kind: "forfeited",
      signature: "SIG",
      caller: who,
      principal: 20_000_000n,
      receiptBalance: 3_000n,
      receiptSwept: 2_000n,
    });
  });

  it("finds a Settle and a Reclaim, and nothing in logs without an exit event", () => {
    const settled = getSettledEventEncoder().encode({
      loanNumber: 5n,
      card: who,
      player: who,
      caller: who,
      price: 31_450_000n,
      toPool: 20_200_000n,
      toPlayer: 11_250_000n,
      priorBalance: 0n,
      toClaim: true,
    });
    expect(exitFromLogs("S", [line(settled)], 5n)).toMatchObject({
      kind: "settled",
      caller: who,
      price: 31_450_000n,
    });
    const reclaimed = getReclaimedEventEncoder().encode({ loanNumber: 5n, card: who, player: who, paid: 1n });
    expect(exitFromLogs("R", [line(reclaimed)], 5n)).toEqual({ kind: "reclaimed", signature: "R" });
    expect(exitFromLogs("N", ["Program log: nothing", "Program data: AAAA"], 5n)).toBeNull();
  });
});

describe("only the exit of this Loan number counts", () => {
  const who = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
  const line = (bytes: ArrayLike<number>) => `Program data: ${Buffer.from(bytes).toString("base64")}`;
  const settledOf = (loanNumber: bigint, price: bigint) =>
    line(
      getSettledEventEncoder().encode({
        loanNumber,
        card: who,
        player: who,
        caller: who,
        price,
        toPool: 1n,
        toPlayer: 1n,
        priorBalance: 0n,
        toClaim: true,
      }),
    );
  const soldOf = (loanNumber: bigint) =>
    line(
      getForfeitedEventEncoder().encode({
        loanNumber,
        card: who,
        player: who,
        caller: who,
        treasury: who,
        principal: 20n,
        fee: 1n,
        receiptBalance: 0n,
        receiptSwept: 0n,
      }),
    );
  const reclaimedOf = (loanNumber: bigint) =>
    line(getReclaimedEventEncoder().encode({ loanNumber, card: who, player: who, paid: 0n }));

  it("ignores an earlier Loan's exit on the same address", () => {
    const history = [{ signature: "older", logs: [settledOf(4n, 30n)] }];
    expect(exitFromHistory(5n, history)).toBeNull();
    expect(exitFromHistory(4n, history)).toMatchObject({ kind: "settled", signature: "older", price: 30n });
  });

  it("takes the matching one when the history holds both, newest first", () => {
    const history = [
      { signature: "newer", logs: [soldOf(5n)] },
      { signature: "older", logs: [settledOf(4n, 30n)] },
    ];
    expect(exitFromHistory(5n, history)).toMatchObject({ kind: "forfeited", signature: "newer" });
    expect(exitFromHistory(4n, history)).toMatchObject({ kind: "settled", signature: "older" });
  });

  it("checks the number for a Reclaim and for a forfeiture too, and skips a wrong one in the same logs", () => {
    expect(exitFromHistory(5n, [{ signature: "r", logs: [reclaimedOf(4n)] }])).toBeNull();
    expect(exitFromHistory(5n, [{ signature: "r", logs: [reclaimedOf(5n)] }])).toEqual({
      kind: "reclaimed",
      signature: "r",
    });
    expect(exitFromHistory(5n, [{ signature: "s", logs: [soldOf(4n)] }])).toBeNull();
    expect(exitFromHistory(5n, [{ signature: "m", logs: [settledOf(4n, 1n), soldOf(5n)] }])).toMatchObject({
      kind: "forfeited",
    });
  });
});

describe("a transaction that does not fit is not sent", () => {
  it("is refused with its size, before the broadcast and before the callback that writes its signature down", async () => {
    const { generateKeyPairSigner } = await import("@solana/kit");
    const { createChain, PACKET_LIMIT, TRANSACTION_TOO_LARGE } = await import("../src/chain");
    const feePayer = await generateKeyPairSigner();
    let broadcasts = 0;
    let written = 0;
    const rpc = {
      getLatestBlockhash: () => ({
        send: async () => ({
          value: { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 10n },
        }),
      }),
      sendTransaction: () => ({
        send: async () => {
          broadcasts++;
        },
      }),
    };
    const chain = createChain({ rpcUrl: "http://127.0.0.1:1", rpc: rpc as never });
    const memo = (bytes: number) => ({
      programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
      data: new Uint8Array(bytes),
    });
    const refused = await chain.send({
      feePayer,
      standard: STANDARD_CORE,
      instructions: [memo(1_300)],
      beforeBroadcast: async () => {
        written++;
      },
    });
    expect(refused).toMatchObject({ ok: false, programError: TRANSACTION_TOO_LARGE });
    expect(refused.ok === false && refused.error).toMatch(new RegExp(`over the ${PACKET_LIMIT} byte limit`));
    expect(refused.ok === false && refused.uncertain).toBeUndefined();
    expect(broadcasts).toBe(0);
    expect(written).toBe(0);
    // one that fits goes on to the broadcast
    const fits = await chain.send({
      feePayer,
      standard: STANDARD_CORE,
      instructions: [memo(100)],
      beforeBroadcast: async () => {
        written++;
      },
    });
    expect(written).toBe(1);
    expect(broadcasts).toBe(1);
    expect(fits.ok).toBe(false);
  });
});

describe("the lookup table a transaction is compressed with follows the Card's standard", () => {
  it("names our pNFT table alone for a pNFT exit and the Core table alone for a Core one, for sends and simulations", async () => {
    const { generateKeyPairSigner, getBase64Encoder, getTransactionDecoder } = await import("@solana/kit");
    const { createChain } = await import("../src/chain");
    const { decodeV0Message } = await import("../src/transaction");
    const feePayer = await generateKeyPairSigner();
    const shared = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
    const CORE = address("9xQeWvG8dTXLtwLMsmCgUdZQCaZtTAHQq5oZVSGeMGKk");
    const PNFT = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
    const wires: string[] = [];
    const rpc = {
      getLatestBlockhash: () => ({
        send: async () => ({
          value: { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 10n },
        }),
      }),
      sendTransaction: (wire: string) => ({
        send: async () => {
          wires.push(wire);
        },
      }),
      simulateTransaction: (wire: string) => ({
        send: async () => {
          wires.push(wire);
          return { value: { err: null, logs: [] } };
        },
      }),
      getSignatureStatuses: () => ({ send: async () => ({ value: [{ confirmationStatus: "confirmed" }] }) }),
    };
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: rpc as never,
      lookupTables: { [CORE]: [shared] },
      pnftLookupTables: { [PNFT]: [shared] },
    });
    const instructions = [
      {
        programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
        accounts: [{ address: shared, role: 0 }],
        data: new Uint8Array(1),
      },
    ];
    const tablesOf = (wire: string) =>
      decodeV0Message(
        getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(wire))).messageBytes,
      ).addressTableLookups?.map((l) => l.lookupTableAddress);
    await chain.send({ feePayer, instructions, standard: STANDARD_PNFT });
    await chain.simulate({ feePayer, instructions, standard: STANDARD_PNFT });
    await chain.send({ feePayer, instructions, standard: STANDARD_CORE });
    await chain.simulate({ feePayer, instructions, standard: STANDARD_CORE });
    expect(wires.map(tablesOf)).toEqual([[PNFT], [PNFT], [CORE], [CORE]]);
  });
});

describe("which program a simulation failed in", () => {
  it("names the innermost failing program, the one whose line comes first", async () => {
    const { failedProgramFromLogs } = await import("../src/chain");
    const logs = [
      "Program DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh invoke [1]",
      "Program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s invoke [2]",
      "Program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s failed: custom program error: 0x1",
      "Program DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh failed: custom program error: 0x1",
    ];
    expect(failedProgramFromLogs(logs)).toBe("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
    expect(failedProgramFromLogs(["Program x invoke [1]", "Program x success"])).toBeUndefined();
  });
});

describe("what became of a transaction that was sent", () => {
  const processedRefusal = {
    err: { InstructionError: [0, { Custom: 6007 }] },
    confirmationStatus: "processed",
  };
  const confirmed = { err: null, confirmationStatus: "confirmed" };
  /** An RPC that answers each status read from `statuses` in turn (the last repeats) at one block height. */
  const rpcWith = (statuses: unknown[], height: bigint) => {
    let read = 0;
    return {
      getLatestBlockhash: () => ({
        send: async () => ({
          value: { blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k", lastValidBlockHeight: 100n },
        }),
      }),
      sendTransaction: () => ({ send: async () => {} }),
      getSignatureStatuses: () => ({
        send: async () => ({ value: [statuses[Math.min(read++, statuses.length - 1)]] }),
      }),
      getBlockHeight: () => ({ send: async () => height }),
    };
  };
  const SIGNATURE = "5".repeat(88);

  it("is unknown while its refusal is not confirmed: a fork that is dropped takes the refusal with it", async () => {
    const { createChain } = await import("../src/chain");
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: rpcWith([processedRefusal], 50n) as never,
    });
    expect(await chain.signatureStatus(SIGNATURE, 100n)).toBe("unknown");
  });

  it("failed once its refusal is confirmed, or once it is unseen past its blockhash and still unseen on a second read", async () => {
    const { createChain } = await import("../src/chain");
    const refused = { ...processedRefusal, confirmationStatus: "finalized" };
    const one = createChain({ rpcUrl: "http://127.0.0.1:1", rpc: rpcWith([refused], 50n) as never });
    expect(await one.signatureStatus(SIGNATURE, 100n)).toBe("failed");
    const two = createChain({ rpcUrl: "http://127.0.0.1:1", rpc: rpcWith([null], 101n) as never });
    expect(await two.signatureStatus(SIGNATURE, 100n)).toBe("failed");
  });

  it("is confirmed when it landed between the status read and the read that showed its blockhash expired", async () => {
    const { createChain } = await import("../src/chain");
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: rpcWith([null, confirmed], 101n) as never,
    });
    expect(await chain.signatureStatus(SIGNATURE, 100n)).toBe("confirmed");
  });

  it("a send waits through a refusal that is not confirmed, and succeeds when the transaction then confirms", async () => {
    const { generateKeyPairSigner } = await import("@solana/kit");
    const { createChain } = await import("../src/chain");
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: rpcWith([processedRefusal, confirmed], 50n) as never,
      sleep: async () => {},
    });
    const sent = await chain.send({
      feePayer: await generateKeyPairSigner(),
      standard: STANDARD_CORE,
      instructions: [
        { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), data: new Uint8Array(8) },
      ],
    });
    expect(sent.ok).toBe(true);
  });

  it("a send its node's recent statuses never showed asks the history before calling it expired, and finds it landed", async () => {
    const { generateKeyPairSigner } = await import("@solana/kit");
    const { createChain } = await import("../src/chain");
    const rpc = {
      ...rpcWith([null], 101n),
      getSignatureStatuses: (_: unknown, options?: { searchTransactionHistory?: boolean }) => ({
        send: async () => ({ value: [options?.searchTransactionHistory ? confirmed : null] }),
      }),
    };
    const chain = createChain({ rpcUrl: "http://127.0.0.1:1", rpc: rpc as never, sleep: async () => {} });
    const sent = await chain.send({
      feePayer: await generateKeyPairSigner(),
      standard: STANDARD_CORE,
      instructions: [
        { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), data: new Uint8Array(8) },
      ],
    });
    expect(sent.ok).toBe(true);
  });

  it("a send whose wait runs out with the refusal still unconfirmed is uncertain, not failed, and names what to ask about later", async () => {
    const { generateKeyPairSigner } = await import("@solana/kit");
    const { createChain } = await import("../src/chain");
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: rpcWith([processedRefusal], 50n) as never,
      confirmTimeoutMs: 0,
      sleep: async () => {},
    });
    const sent = await chain.send({
      feePayer: await generateKeyPairSigner(),
      standard: STANDARD_CORE,
      instructions: [
        { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), data: new Uint8Array(8) },
      ],
    });
    expect(sent.ok === false && sent.uncertain).toEqual({
      signature: expect.stringMatching(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
      lastValidBlockHeight: 100n,
    });
  });
});
