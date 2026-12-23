import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type DasCall,
  getForfeitedEventEncoder,
  getLoanEncoder,
  getLostCardForfeitedEventEncoder,
  getReclaimedEventEncoder,
  getSettledEventEncoder,
  KASOR_PROGRAM_ADDRESS,
  LOAN_DISCRIMINATOR,
  LoanState,
} from "@kasor/sdk";
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { exitFromHistory, exitFromLogs, LOAN_STATE_OFFSET, programErrorName } from "../src/chain";
import { BOT_ENV, loanFor } from "./support";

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
    for (const [name, number] of [
      ["QuoteExpired", 6003],
      ["WrongTreasury", 6007],
      ["InsufficientFloat", 6012],
      ["InvalidDestinationToken", 6031],
      ["InvalidCollection", 6032],
    ]) {
      const error = {
        context: {
          logs: [
            `Program log: AnchorError thrown in cc_buyback. Error Code: ${name}. Error Number: ${number}.`,
          ],
        },
      };
      expect(programErrorName(error)).toBe(name);
    }
  });

  it("names nothing for an error that is not the program's", () => {
    expect(programErrorName(new Error("blockhash not found"))).toBeUndefined();
  });
});

/** Logs as the chain writes them: the lines inside one call of the Kasor program. */
const inKasor = (lines: string[]) => [
  `Program ${KASOR_PROGRAM_ADDRESS} invoke [1]`,
  ...lines,
  `Program ${KASOR_PROGRAM_ADDRESS} success`,
];

describe("reading how a Loan ended from a transaction's logs", () => {
  const who = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
  const line = (bytes: ArrayLike<number>) => `Program data: ${Buffer.from(bytes).toString("base64")}`;

  it("finds a lost compressed Card's closure, with who the tree showed owning it, none when burned", () => {
    const encode = (ownerNow: typeof who | null) =>
      getLostCardForfeitedEventEncoder().encode({
        loanNumber: 5n,
        card: who,
        player: who,
        caller: who,
        ownerNow,
        principal: 20_000_000n,
        fee: 200_000n,
        receiptBalance: 0n,
        receiptSwept: 0n,
      });
    expect(exitFromLogs("SIG", inKasor([line(encode(who))]), 5n)).toEqual({
      kind: "lost",
      signature: "SIG",
      caller: who,
      ownerNow: who,
      principal: 20_000_000n,
      receiptBalance: 0n,
      receiptSwept: 0n,
    });
    expect(exitFromLogs("SIG", inKasor([line(encode(null))]), 5n)).toMatchObject({
      kind: "lost",
      ownerNow: null,
    });
    expect(exitFromLogs("SIG", inKasor([line(encode(who))]), 6n)).toBeNull();
  });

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
    expect(exitFromLogs("SIG", inKasor(["Program log: x", line(event)]), 5n)).toEqual({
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
    expect(exitFromLogs("S", inKasor([line(settled)]), 5n)).toMatchObject({
      kind: "settled",
      caller: who,
      price: 31_450_000n,
    });
    const reclaimed = getReclaimedEventEncoder().encode({ loanNumber: 5n, card: who, player: who, paid: 1n });
    expect(exitFromLogs("R", inKasor([line(reclaimed)]), 5n)).toEqual({ kind: "reclaimed", signature: "R" });
    expect(exitFromLogs("N", inKasor(["Program log: nothing", "Program data: AAAA"]), 5n)).toBeNull();
  });

  it("takes no event another program logged, even one carrying a Kasor event's bytes", () => {
    const reclaimed = getReclaimedEventEncoder().encode({ loanNumber: 5n, card: who, player: who, paid: 1n });
    const elsewhere = [
      "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA invoke [1]",
      line(reclaimed),
      "Program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA success",
    ];
    expect(exitFromLogs("F", elsewhere, 5n)).toBeNull();
    expect(exitFromLogs("F", [line(reclaimed)], 5n)).toBeNull();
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
    const history = [{ signature: "older", logs: inKasor([settledOf(4n, 30n)]) }];
    expect(exitFromHistory(5n, history)).toBeNull();
    expect(exitFromHistory(4n, history)).toMatchObject({ kind: "settled", signature: "older", price: 30n });
  });

  it("takes the matching one when the history holds both, newest first", () => {
    const history = [
      { signature: "newer", logs: inKasor([soldOf(5n)]) },
      { signature: "older", logs: inKasor([settledOf(4n, 30n)]) },
    ];
    expect(exitFromHistory(5n, history)).toMatchObject({ kind: "forfeited", signature: "newer" });
    expect(exitFromHistory(4n, history)).toMatchObject({ kind: "settled", signature: "older" });
  });

  it("checks the number for a Reclaim and for a forfeiture too, and skips a wrong one in the same logs", () => {
    expect(exitFromHistory(5n, [{ signature: "r", logs: inKasor([reclaimedOf(4n)]) }])).toBeNull();
    expect(exitFromHistory(5n, [{ signature: "r", logs: inKasor([reclaimedOf(5n)]) }])).toEqual({
      kind: "reclaimed",
      signature: "r",
    });
    expect(exitFromHistory(5n, [{ signature: "s", logs: inKasor([soldOf(4n)]) }])).toBeNull();
    expect(
      exitFromHistory(5n, [{ signature: "m", logs: inKasor([settledOf(4n, 1n), soldOf(5n)]) }]),
    ).toMatchObject({
      kind: "forfeited",
    });
  });
});

describe("what became of a transaction that was sent", () => {
  const processedRefusal = {
    err: { InstructionError: [0, { Custom: 6007 }] },
    confirmationStatus: "processed",
  };
  const confirmed = { err: null, confirmationStatus: "confirmed" };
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
  const signedMemo = async () => {
    const { generateKeyPairSigner } = await import("@solana/kit");
    const { buildSignedTransaction } = await import("@kasor/sdk");
    return buildSignedTransaction({
      feePayer: await generateKeyPairSigner(),
      instructions: [
        { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), data: new Uint8Array(8) },
      ],
      blockhash: {
        blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never,
        lastValidBlockHeight: 100n,
      },
    });
  };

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
    const { createChain } = await import("../src/chain");
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: rpcWith([processedRefusal, confirmed], 50n) as never,
      sleep: async () => {},
    });
    const sent = await chain.sendTransaction({ transaction: await signedMemo(), lastValidBlockHeight: 100n });
    expect(sent.ok).toBe(true);
  });

  it("a send its node's recent statuses never showed asks the history before calling it expired, and finds it landed", async () => {
    const { createChain } = await import("../src/chain");
    const rpc = {
      ...rpcWith([null], 101n),
      getSignatureStatuses: (_: unknown, options?: { searchTransactionHistory?: boolean }) => ({
        send: async () => ({ value: [options?.searchTransactionHistory ? confirmed : null] }),
      }),
    };
    const chain = createChain({ rpcUrl: "http://127.0.0.1:1", rpc: rpc as never, sleep: async () => {} });
    const sent = await chain.sendTransaction({ transaction: await signedMemo(), lastValidBlockHeight: 100n });
    expect(sent.ok).toBe(true);
  });

  it("a send whose wait runs out with the refusal still unconfirmed is uncertain, not failed, and names what to ask about later", async () => {
    const { createChain } = await import("../src/chain");
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: rpcWith([processedRefusal], 50n) as never,
      confirmTimeoutMs: 0,
      sleep: async () => {},
    });
    const sent = await chain.sendTransaction({ transaction: await signedMemo(), lastValidBlockHeight: 100n });
    expect(sent.ok === false && sent.uncertain).toEqual({
      signature: expect.stringMatching(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
      lastValidBlockHeight: 100n,
    });
  });
});

describe("a compiled transaction through the chain", () => {
  const BLOCKHASH = {
    blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never,
    lastValidBlockHeight: 10n,
  };
  const memo = [
    { programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), data: new Uint8Array(8) },
  ];
  const TOKEN_METADATA = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

  async function world(
    options: {
      dryRun?: boolean;
      botEnv?: Record<string, string>;
      simulation?: unknown;
      simulateThrows?: boolean;
    } = {},
  ) {
    const { generateKeyPairSigner } = await import("@solana/kit");
    const { buildSignedTransaction } = await import("@kasor/sdk");
    const { createChain } = await import("../src/chain");
    const { botChainOptions } = await import("../src/bot-chain");
    const { loadBotConfig } = await import("../src/env");
    const feePayer = await generateKeyPairSigner();
    const calls: string[] = [];
    const rpc = {
      sendTransaction: () => ({
        send: async () => {
          calls.push("send");
        },
      }),
      simulateTransaction: (_wire: string, config: { sigVerify?: boolean }) => ({
        send: async () => {
          calls.push(`simulate sigVerify=${config.sigVerify}`);
          if (options.simulateThrows) throw new Error("fetch failed");
          return { value: options.simulation ?? { err: null, logs: [], unitsConsumed: 1_234n } };
        },
      }),
      getSignatureStatuses: () => ({ send: async () => ({ value: [{ confirmationStatus: "confirmed" }] }) }),
    };
    const fixed = { rpc: rpc as never, sleep: async () => {} };
    const chain = options.botEnv
      ? createChain({
          ...botChainOptions(loadBotConfig({ ...BOT_ENV, ...options.botEnv }), {}),
          ...fixed,
        })
      : createChain({ rpcUrl: "http://127.0.0.1:1", dryRun: options.dryRun, ...fixed });
    const signed = await buildSignedTransaction({ feePayer, instructions: memo, blockhash: BLOCKHASH });
    return { chain, calls, signed, feePayer };
  }

  it("is broadcast as it was signed, after its signature was handed to the callback", async () => {
    const { getSignatureFromTransaction } = await import("@solana/kit");
    const w = await world();
    const pending: unknown[] = [];
    const sent = await w.chain.sendTransaction({
      transaction: w.signed,
      lastValidBlockHeight: 10n,
      beforeBroadcast: async (p) => {
        pending.push(p);
        w.calls.push("written");
      },
    });
    const signature = getSignatureFromTransaction(w.signed);
    expect(sent).toEqual({ ok: true, signature });
    expect(pending).toEqual([{ signature, lastValidBlockHeight: 10n }]);
    expect(w.calls).toEqual(["written", "send"]);
  });

  it("is only simulated on a dry run, and nothing is written down", async () => {
    const w = await world({ dryRun: true });
    let written = 0;
    const sent = await w.chain.sendTransaction({
      transaction: w.signed,
      lastValidBlockHeight: 10n,
      beforeBroadcast: async () => {
        written++;
      },
    });
    expect(sent.ok === false && sent.error).toBe(
      "dry run, not sent: simulation succeeded (1234 compute units)",
    );
    expect(written).toBe(0);
    expect(w.calls).toEqual(["simulate sigVerify=false"]);
  });

  it("is only simulated by a Bot started with DRY_RUN=1, and sent by one started without", async () => {
    const send = async (botEnv: Record<string, string>) => {
      const w = await world({ botEnv });
      const sent = await w.chain.sendTransaction({ transaction: w.signed, lastValidBlockHeight: 10n });
      return { error: sent.ok ? undefined : sent.error, calls: w.calls };
    };
    expect(await send({ DRY_RUN: "1" })).toEqual({
      error: "dry run, not sent: simulation succeeded (1234 compute units)",
      calls: ["simulate sigVerify=false"],
    });
    expect(await send({})).toEqual({ error: undefined, calls: ["send"] });
  });

  it("is simulated unsigned, and a failure names the innermost program that failed", async () => {
    const w = await world({
      simulation: {
        err: { InstructionError: [0, { Custom: 6007 }] },
        logs: [
          `Program ${TOKEN_METADATA} failed: custom program error: 0x65`,
          "Program DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh failed: custom program error: 0x65",
        ],
      },
    });
    const unsigned = { ...w.signed, signatures: { [w.feePayer.address]: null } };
    expect(await w.chain.simulateTransaction(unsigned as never)).toEqual({
      ok: false,
      error: 'simulation failed {"InstructionError":[0,{"Custom":6007}]}',
      programError: "custom-error-101",
      failedProgram: TOKEN_METADATA,
    });
    const clean = await world();
    expect(await clean.chain.simulateTransaction(unsigned as never)).toEqual({ ok: true });
  });

  it("a simulation the node could not answer is a failure that names no program", async () => {
    const w = await world({ simulateThrows: true });
    expect(await w.chain.simulateTransaction(w.signed)).toEqual({
      ok: false,
      error: "fetch failed",
      programError: undefined,
    });
  });
});

describe("our lookup table for a Card standard", () => {
  it("is the Core table for a Core Card and the pNFT table for a pNFT and a Legacy NFT", async () => {
    const { createChain } = await import("../src/chain");
    const core = { [address("9xQeWvG8dTXLtwLMsmCgUdZQCaZtTAHQq5oZVSGeMGKk")]: [] };
    const pnft = { [address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs")]: [] };
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: {} as never,
      lookupTables: core,
      pnftLookupTables: pnft,
    });
    expect(await chain.lookupTableFor("core")).toBe(core);
    expect(await chain.lookupTableFor("pnft")).toBe(pnft);
    expect(await chain.lookupTableFor("legacy")).toBe(pnft);
  });

  it("is none when the Bot was started without it", async () => {
    const { createChain } = await import("../src/chain");
    const chain = createChain({ rpcUrl: "http://127.0.0.1:1", rpc: {} as never });
    expect(await chain.lookupTableFor("core")).toBeNull();
    expect(await chain.lookupTableFor("pnft")).toBeNull();
  });
});

describe("reading a compressed Card from the DAS API", () => {
  const cnft = (name: string) =>
    JSON.parse(
      readFileSync(
        fileURLToPath(new URL(`../../../programs/kasor/tests/fixtures/cnft/${name}.json`, import.meta.url)),
        "utf8",
      ),
    );
  const CARD = address("3eoiZ9gED6v3BR9qczoZGRmk8t7TQdfbLeRysFJrmuHo");
  const tree = cnft("tree");
  /** An RPC that answers only the tree's account, counting how often it is read. */
  const treeRpc = () => {
    let reads = 0;
    const rpc = {
      getAccountInfo: (at: string) => ({
        send: async () => {
          reads++;
          return {
            context: { slot: 1n },
            value:
              at === tree.pubkey
                ? {
                    data: [tree.data, "base64"],
                    owner: tree.owner,
                    lamports: BigInt(tree.lamports),
                    executable: false,
                    space: 0n,
                  }
                : null,
          };
        },
      }),
    };
    return { rpc, reads: () => reads };
  };
  const answering =
    (asset: unknown, proof: unknown): DasCall =>
    async (method) =>
      method === "getAsset" ? asset : proof;

  it("reads the leaf and the proof below the canopy, knowing Collector Crypt's tree's shape without its account", async () => {
    const { createChain } = await import("../src/chain");
    const r = treeRpc();
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: r.rpc as never,
      das: answering(cnft("das_get_asset").result, cnft("das_get_asset_proof").result),
    });
    const card = await chain.compressedCard?.(CARD);
    expect(card).toMatchObject({ card: CARD, leaf: { nonce: 161n } });
    expect(card?.proof).toHaveLength(6);
    expect(r.reads()).toBe(0);
  });

  it("reads an address the API does not know as no Card, and throws when the API cannot be asked", async () => {
    const { createChain } = await import("../src/chain");
    const unknown = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: treeRpc().rpc as never,
      das: answering(null, null),
    });
    expect(await unknown.compressedCard?.(CARD)).toBeNull();
    const down = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: treeRpc().rpc as never,
      das: async () => {
        throw new Error("DAS 503");
      },
    });
    await expect(down.compressedCard?.(CARD)).rejects.toThrow("DAS 503");
  });

  it("reads a Card someone other than the Custody owns as lost, and gives the Exits our compressed table", async () => {
    const { createChain } = await import("../src/chain");
    const table = { [address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs")]: [CARD] };
    const chain = createChain({
      rpcUrl: "http://127.0.0.1:1",
      rpc: treeRpc().rpc as never,
      das: answering(cnft("das_get_asset").result, cnft("das_get_asset_proof").result),
      compressedLookupTables: table,
    });
    const custody = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
    expect(await chain.lostCompressedCard?.(CARD, custody)).toMatchObject({
      card: CARD,
      leafNow: { __kind: "Leaf", owner: cnft("das_get_asset").result.ownership.owner },
    });
    expect(await chain.lookupTableFor("compressed")).toEqual(table);
  });
});
