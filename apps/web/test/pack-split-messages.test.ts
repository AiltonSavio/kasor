import {
  buildSignedTransaction,
  COLLECTOR_CRYPT_CORE_COLLECTION,
  COLLECTOR_CRYPT_TREE,
  FOUNDATION_RULE_SET_ADDRESS,
  findCompressedCardAddress,
  findConfigPda,
  findPnftTokenAddress,
  findSplitPda,
  getConfigDecoder,
  getConfigEncoder,
  getJoinSplitInstructionAsync,
  getPackSplitDecoder,
  getPackSplitEncoder,
  getPackSplitSize,
  getSplitHandoverTableAddresses,
  KASOR_PROGRAM_ADDRESS,
  SplitState,
} from "@kasor/sdk";
import {
  type Address,
  address,
  blockhash,
  createKeyPairSignerFromPrivateKeyBytes,
  getAddressDecoder,
  getAddressEncoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  type ReadonlyUint8Array,
} from "@solana/kit";
import { afterEach, expect, it, vi } from "vitest";
import type { Pack } from "@/lib/packs";
import { type SplitChainOptions, splitChain } from "@/server/packSplit/chain";
import { openSplit } from "@/server/packSplit/open";
import { payPackTransaction } from "@/server/packSplit/payPack";
import type { StockValues } from "@/server/packSplit/pricing";
import { splitTable, splitTableAddresses } from "../scripts/pack-split-table";
import recorded from "./fixtures/cc-quote-custody.json";
import stock from "./fixtures/pack-split-eipokemon-50-stock.json";
import fixture from "./fixtures/pack-tx-e1.json";

// Snapshots are complete base64 messages captured with the original builders and fixed signer seeds.
const key = (n: number) => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const lifetime = { blockhash: blockhash(key(9)), lastValidBlockHeight: 100n };
const usdcMint = key(3);
const lookupTable = key(4);
const ccPolicy = key(5);
const ccTreasury = address(fixture.treasury);
const pack = fixture.packs[0];
const memo = `${pack.memo}:open`;
const base64 = (bytes: ReadonlyUint8Array) => Buffer.from(bytes).toString("base64");
const decode = (wire: string) => getTransactionDecoder().decode(Buffer.from(wire, "base64"));
const signer = (n: number) => createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(32).fill(n));
afterEach(() => {
  vi.unstubAllGlobals();
});

it("compiles a pack payment from Kit addresses with a separate payer", () => {
  const input = {
    program: KASOR_PROGRAM_ADDRESS,
    server: key(1),
    feePayer: key(2),
    lookupTable,
    recentBlockhash: lifetime.blockhash,
    ccTransaction: Buffer.from(pack.transaction, "base64"),
    memo,
    expiry: 1796100000,
    accounts: {
      config: key(11),
      splitConfig: key(12),
      split: key(13),
      escrow: key(14),
      reserve: key(15),
      reimburseAuthority: key(16),
      reimbursePool: key(17),
      ccTreasury,
      usdcMint,
    },
  };
  const tx = payPackTransaction(input);
  expect(base64(tx.messageBytes)).toMatchSnapshot();
});

it("keeps the compiled open and join messages", async () => {
  const server = await signer(1);
  const player = await signer(2);
  const opened = await openSplit(
    { player: key(6), machine: "eipokemon_50", question: "types", answer: 1 },
    {
      server,
      usdcMint,
      packs: async () => [{ ...stock.pack, price: 50, buybackPct: 100 } as unknown as Pack],
      handoverShare: () => 1,
      stock: () => stock.stock as unknown as StockValues,
      staleStock: () => {},
      pulls: async () => undefined,
      splitConfig: async () => ({ nextSplitId: 4n, maxPot: 250000000n, paused: false }),
      blockhash: async () => lifetime,
      putRecord: async () => {},
    },
  );
  if (!opened.ok) throw new Error(opened.message);
  expect(base64(decode(opened.transaction).messageBytes)).toMatchSnapshot("open");
  const split = address(opened.split);
  const join = await getJoinSplitInstructionAsync({
    player,
    split,
    escrow: await findPnftTokenAddress(split, usdcMint),
    playerToken: await findPnftTokenAddress(player.address, usdcMint),
    usdcMint,
    answer: 0,
    price: BigInt(opened.prices[0]),
  });
  const joined = await buildSignedTransaction({
    feePayer: player,
    instructions: [join],
    blockhash: lifetime,
  });
  expect(base64(joined.messageBytes)).toMatchSnapshot("join");
});

async function runner(shared: Address[] = []) {
  const server = await signer(1);
  const [split] = await findSplitPda({ splitId: 4n });
  const [config] = await findConfigPda();
  const empty = getPackSplitDecoder().decode(new Uint8Array(getPackSplitSize()));
  const state = getPackSplitEncoder().encode({
    ...empty,
    splitId: 4n,
    opener: key(6),
    answerCount: 2,
    answers: empty.answers.map((a, i) => ({ ...a, holder: key(6 + i) })),
    ccTreasury,
  });
  const settings = getConfigEncoder().encode({
    ...getConfigDecoder().decode(new Uint8Array(1024)),
    usdcMint,
    ccPolicy,
    treasury: key(10),
  });
  const table = Buffer.concat([
    Buffer.alloc(56),
    ...[...shared, ...getSplitHandoverTableAddresses(ccPolicy)].map((a) =>
      Buffer.from(getAddressEncoder().encode(a)),
    ),
  ]);
  const tree = Buffer.alloc(56 + 24 + 40 + 32 * 6);
  tree.writeUInt32LE(6, 6);
  const compressed = await findCompressedCardAddress(COLLECTOR_CRYPT_TREE, 1n);
  const asset = {
    interface: "MplBubblegumV2",
    id: compressed,
    burnt: false,
    ownership: { owner: split },
    grouping: [{ group_key: "collection", group_value: COLLECTOR_CRYPT_CORE_COLLECTION }],
    compression: {
      compressed: true,
      tree: COLLECTOR_CRYPT_TREE,
      leaf_id: 1,
      flags: 0,
      data_hash: key(20),
      creator_hash: key(21),
      asset_data_hash: key(22),
      asset_hash: key(23),
    },
  };
  const proof = {
    tree_id: COLLECTOR_CRYPT_TREE,
    node_index: 65,
    leaf: key(23),
    root: key(24),
    proof: Array.from({ length: 6 }, (_, i) => key(30 + i)),
  };
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) =>
    Response.json({ result: JSON.parse(String(init.body)).method === "getAsset" ? asset : proof }),
  );
  const account = (data: ReadonlyUint8Array) => ({
    data: [base64(data), "base64"],
    owner: KASOR_PROGRAM_ADDRESS,
    lamports: 1n,
    executable: false,
    space: BigInt(data.length),
  });
  const accounts = new Map<Address, ReadonlyUint8Array>([
    [config, settings],
    [lookupTable, table],
    [COLLECTOR_CRYPT_TREE, tree],
  ]);
  const result = (value: unknown) => ({ send: async () => value });
  const messages: Record<string, string> = {};
  let name = "pay";
  const rpc = {
    getProgramAccounts: () => result([{ pubkey: split, account: account(state) }]),
    getAccountInfo: (at: Address) => {
      const data = accounts.get(at);
      return result({ value: data ? account(data) : null });
    },
    getLatestBlockhash: (options: unknown) => {
      expect(options).toEqual({ commitment: "confirmed" });
      return result({ value: lifetime });
    },
    sendTransaction: (wire: string, options: unknown) => {
      expect(options).toEqual({ encoding: "base64", preflightCommitment: "confirmed" });
      expect(decode(wire).signatures[server.address]).toHaveLength(64);
      messages[name] = base64(decode(wire).messageBytes);
      return result("signature");
    },
    getSignatureStatuses: (signatures: string[], options: unknown) => {
      expect(signatures).toEqual(["signature"]);
      expect(options).toEqual({ searchTransactionHistory: false });
      return result({ value: [{ confirmationStatus: "confirmed", err: null }] });
    },
  } as unknown as SplitChainOptions["rpc"];
  const chain = splitChain({
    rpc,
    rpcUrl: "https://example.invalid",
    server,
    lookupTable,
    collection: COLLECTOR_CRYPT_CORE_COLLECTION,
    records: { byQuestion: () => undefined },
    isToken: async () => true,
    now: () => 1796099940000,
  });
  const [view] = await chain.splits();
  return {
    chain,
    view,
    state,
    split,
    messages,
    compressed,
    accounts,
    rpc,
    label: (step: string) => {
      name = step;
    },
  };
}

it("keeps each compiled runner message", async () => {
  const { chain, view, messages, compressed, label } = await runner();
  await chain.buy(view, { transaction: pack.transaction, memo });
  for (const standard of ["core", "pnft", "legacy", "compressed"] as const) {
    const card = {
      standard,
      address: standard === "compressed" ? compressed : key(8),
      ruleSet: standard === "pnft" ? FOUNDATION_RULE_SET_ADDRESS : null,
    };
    label(`confirm ${standard}`);
    await chain.confirm(view, { card, answer: 1, deliverySignature: "1".repeat(64) }, () => {});
    label(`release ${standard}`);
    await chain.releaseLateCard(view, card);
  }
  label("refund");
  await chain.refund(view, 1);
  label("reimburse");
  await chain.reimburse(view, 1);
  label("close");
  await chain.close(view);
  expect(messages).toMatchSnapshot();
});

it("refuses a missing handover table and propagates an RPC failure before sending", async () => {
  const { chain, view, accounts, messages, rpc } = await runner();
  accounts.delete(lookupTable);
  const confirm = () =>
    chain.confirm(
      view,
      {
        card: { standard: "legacy", address: key(8), ruleSet: null },
        answer: 1,
        deliverySignature: "1".repeat(64),
      },
      () => {},
    );
  await expect(confirm()).rejects.toThrow(
    `PACK_SPLIT_LOOKUP_TABLE names ${lookupTable}, which does not exist`,
  );
  vi.spyOn(rpc, "getAccountInfo").mockImplementationOnce(() => {
    throw new Error("RPC offline");
  });
  await expect(confirm()).rejects.toThrow("RPC offline");
  expect(messages).toEqual({});
});

it("leaves a lost payment response to the runner without sending a second time", async () => {
  const { chain, view, rpc } = await runner();
  const send = vi.spyOn(rpc, "sendTransaction").mockImplementationOnce(() => {
    throw new Error("response lost");
  });
  await expect(chain.buy(view, { transaction: pack.transaction, memo })).rejects.toThrow("response lost");
  expect(send).toHaveBeenCalledTimes(1);
});

it("names a handover's own signature before sending it, so a lost answer can be settled later", async () => {
  const { chain, view, rpc } = await runner();
  const order: string[] = [];
  let wire = "";
  vi.spyOn(rpc, "sendTransaction").mockImplementationOnce(((sent: string) => {
    order.push("sent");
    wire = sent;
    throw new Error("response lost");
  }) as never);
  const told: { signature: string; lastValidBlockHeight: bigint }[] = [];
  const card = { standard: "core" as const, address: key(8), ruleSet: null };
  await expect(
    chain.confirm(view, { card, answer: 1, deliverySignature: "1".repeat(64) }, (attempt) => {
      order.push("told");
      told.push(attempt);
    }),
  ).rejects.toThrow("response lost");
  expect(order).toEqual(["told", "sent"]);
  expect(told).toEqual([
    {
      signature: getSignatureFromTransaction(decode(wire)),
      lastValidBlockHeight: lifetime.lastValidBlockHeight,
    },
  ]);

  const asked: unknown[] = [];
  vi.spyOn(rpc, "getSignatureStatuses").mockImplementationOnce(((signatures: string[], options: unknown) => {
    asked.push([signatures, options]);
    return { send: async () => ({ value: [{ confirmationStatus: "finalized", err: null }] }) };
  }) as never);
  expect(await chain.attempt(told[0])).toEqual({ outcome: "landed" });
  expect(asked).toEqual([[[told[0].signature], { searchTransactionHistory: true }]]);
});

it("reads a Done split's Card and true Answer from its account", async () => {
  const { chain, state, rpc, split } = await runner();
  const done = getPackSplitEncoder().encode({
    ...getPackSplitDecoder().decode(state),
    state: SplitState.Done,
    card: key(8),
    trueAnswer: 1,
  });
  vi.spyOn(rpc, "getProgramAccounts").mockImplementationOnce((() => ({
    send: async () => [
      { pubkey: split, account: { data: [base64(done), "base64"], owner: KASOR_PROGRAM_ADDRESS } },
    ],
  })) as never);
  const [view] = await chain.splits();
  expect(view).toMatchObject({ state: "Done", decided: { card: key(8), answer: 1 } });
  expect((await runner()).view.decided).toBeUndefined();
});

it("keeps the devnet table creation and extension in one compiled message", async () => {
  const server = await signer(1);
  const { instructions } = await splitTable(server, ccTreasury, 123456n);
  const tx = await buildSignedTransaction({ feePayer: server, instructions, blockhash: lifetime });
  expect(base64(tx.messageBytes)).toMatchSnapshot();
});

it("keeps the quoted confirmations and the pNFT handover without a rule set", async () => {
  const { chain, view, messages, compressed, label } = await runner(
    await splitTableAddresses(ccTreasury, usdcMint),
  );
  const delivery = { answer: 1, deliverySignature: "1".repeat(64) };
  const pnft = { standard: "pnft" as const, address: key(8), ruleSet: null };
  label("confirm pnft without rule set");
  await chain.confirm(view, { ...delivery, card: pnft }, () => {});
  label("release pnft without rule set");
  await chain.releaseLateCard(view, pnft);
  for (const standard of ["core", "pnft", "legacy", "compressed"] as const) {
    const card = {
      standard,
      address: standard === "compressed" ? compressed : key(8),
      ruleSet: standard === "pnft" ? FOUNDATION_RULE_SET_ADDRESS : null,
    };
    label(`quoted ${standard}`);
    await chain.confirm(view, { ...delivery, card, quote: recorded.response.quote }, () => {});
  }
  expect(messages).toMatchSnapshot();
});

it("sends the same handover whether or not the Card has a Vault-verified value", async () => {
  const { chain, view, messages, label } = await runner();
  const plain = {
    card: { standard: "core" as const, address: key(8), ruleSet: null },
    answer: 1,
    deliverySignature: "1".repeat(64),
  };
  label("plain");
  await chain.confirm(view, plain, () => {});
  label("valued");
  await chain.confirm(view, { ...plain, value: { cents: 3_500, quote: {} as never } }, () => {});
  expect(messages.valued).toBe(messages.plain);
});

it("reads the Quote signer's policy only from an account Collector Crypt's program owns", async () => {
  const { chain, accounts, rpc } = await runner();
  const { ccProgram, policyData } = await chain.quotePolicy();
  expect(policyData).toBeNull();
  const bytes = new Uint8Array(1_932).fill(7);
  const read = rpc.getAccountInfo;
  let owner: Address = ccProgram;
  vi.spyOn(rpc, "getAccountInfo").mockImplementation(((at: Address, options: never) =>
    accounts.has(at)
      ? read(at, options)
      : { send: async () => ({ value: { owner, data: [base64(bytes), "base64"] } }) }) as never);
  expect((await chain.quotePolicy()).policyData).toEqual(bytes);
  owner = KASOR_PROGRAM_ADDRESS;
  expect((await chain.quotePolicy()).policyData).toBeNull();
});

it("dates a handover by its finalized block time, and not before it is final or when it failed", async () => {
  const { chain, rpc } = await runner();
  let tx: unknown = null;
  const asked = vi.fn();
  Object.assign(rpc, {
    getTransaction: (...args: unknown[]) => {
      asked(...args);
      return { send: async () => tx };
    },
  });
  expect(await chain.landedAt("handover")).toBeUndefined();
  tx = { blockTime: 1_797_811_200n, meta: { err: null } };
  expect(await chain.landedAt("handover")).toBe(1_797_811_200_000);
  tx = { blockTime: 1_797_811_200n, meta: { err: "AccountInUse" } };
  expect(await chain.landedAt("handover")).toBeUndefined();
  expect(asked).toHaveBeenCalledWith("handover", expect.objectContaining({ commitment: "finalized" }));
});

it("reads when a Split's account was last used from its newest finalized transaction", async () => {
  const { chain, rpc, split } = await runner();
  let history: unknown[] = [];
  const asked = vi.fn();
  Object.assign(rpc, {
    getSignaturesForAddress: (...args: unknown[]) => {
      asked(...args);
      return { send: async () => history };
    },
  });
  expect(await chain.movedAt(split)).toBeUndefined();
  history = [{ signature: "close", blockTime: 1_797_811_200n }];
  expect(await chain.movedAt(split)).toBe(1_797_811_200_000);
  expect(asked).toHaveBeenCalledWith(split, { commitment: "finalized", limit: 1 });
});
