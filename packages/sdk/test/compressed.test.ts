import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AccountRole, address, generateKeyPairSigner, getBase64Encoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  BUBBLEGUM_PROGRAM_ADDRESS,
  COLLECTOR_CRYPT_CORE_COLLECTION,
  COLLECTOR_CRYPT_TREE,
  COLLECTOR_CRYPT_TREE_CONFIG,
  compressedHandoverRefusal,
  dasOverHttp,
  findCompressedCardAddress,
  findTreeConfigAddress,
  getConfirmDeliveryCompressedInstructionDataDecoder,
  getConfirmDeliveryInstructions,
  getReleaseLateCompressedInstructionDataDecoder,
  getReleaseLateInstructions,
  getSplitHandoverTableAddresses,
  readCompressedCard,
  SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT,
  splitCardOf,
  treeShapeOf,
} from "../src";

const cnft = fileURLToPath(new URL("../../../programs/kasor/tests/fixtures/cnft/", import.meta.url));
const json = (file: string) => JSON.parse(readFileSync(`${cnft}${file}.json`, "utf8"));
const asset = json("das_get_asset").result;
const proof = json("das_get_asset_proof").result;
const treeData = new Uint8Array(getBase64Encoder().encode(json("tree").data));

const CARD = address("3eoiZ9gED6v3BR9qczoZGRmk8t7TQdfbLeRysFJrmuHo");
const SPLIT = address("8xYnMSt4URxAvKjbsUY37ovcYQBjGPyXxCgSA7pRJQsN");
const WINNER = address("Ben1111111111111111111111111111111111111111");
const ANY = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
const SHAPE = { depth: 20, canopyDepth: 14 };

describe("a compressed Card, read from the DAS API", () => {
  it("is Bubblegum's address of its tree and nonce, and Collector Crypt's tree keeps 14 of its 20 levels", async () => {
    expect(await findCompressedCardAddress(COLLECTOR_CRYPT_TREE, 161n)).toBe(CARD);
    expect(await findTreeConfigAddress(COLLECTOR_CRYPT_TREE)).toBe(COLLECTOR_CRYPT_TREE_CONFIG);
    expect(treeShapeOf(treeData)).toEqual({ depth: 20, canopyDepth: 14 });
  });

  it("reads the leaf and the six proof nodes below the canopy from one getAsset and getAssetProof", () => {
    const card = readCompressedCard(asset, proof, SHAPE);
    expect(card).toMatchObject({
      card: CARD,
      tree: COLLECTOR_CRYPT_TREE,
      owner: "MidJLFXyuVs6s7kKuc9BtwZ22jzJ9zNz6T32RKHen4u",
      delegate: "MidJLFXyuVs6s7kKuc9BtwZ22jzJ9zNz6T32RKHen4u",
      collection: COLLECTOR_CRYPT_CORE_COLLECTION,
      locked: false,
      leaf: { flags: 0, nonce: 161n, index: 161 },
      proof: proof.proof.slice(0, 6),
    });
  });

  it("is not read from answers of two moments, a burnt leaf, a frozen one as movable, or anything but Bubblegum V2", () => {
    expect(readCompressedCard(asset, { ...proof, leaf: asset.compression.data_hash }, SHAPE)).toBeUndefined();
    expect(readCompressedCard({ ...asset, burnt: true }, proof, SHAPE)).toBeUndefined();
    expect(readCompressedCard(asset, { ...proof, proof: proof.proof.slice(0, 6) }, SHAPE)).toBeUndefined();
    expect(readCompressedCard({ ...asset, interface: "V1_NFT" }, proof, SHAPE)).toBeUndefined();
    expect(
      readCompressedCard(
        { ...asset, compression: { ...asset.compression, compressed: false } },
        proof,
        SHAPE,
      ),
    ).toBeUndefined();
    const frozen = { ...asset, ownership: { ...asset.ownership, frozen: true } };
    expect(readCompressedCard(frozen, proof, SHAPE)?.locked).toBe(true);
  });
});

describe("which instruction moves a split's compressed Card", () => {
  it("reads one from the DAS API when its address holds no account, or only lamports someone sent it", () => {
    const held = { standard: "compressed", address: CARD, ruleSet: null };
    expect(splitCardOf(CARD, { owner: undefined, asset })).toEqual(held);
    expect(splitCardOf(CARD, { owner: "11111111111111111111111111111111", asset })).toEqual(held);
  });

  it("reads nothing from an answer about another Card, a V1 leaf or an uncompressed asset", () => {
    expect(splitCardOf(SPLIT, { owner: undefined, asset })).toBeUndefined();
    expect(splitCardOf(CARD, { owner: undefined, asset: { ...asset, interface: "V1_NFT" } })).toBeUndefined();
    const plain = { ...asset, compression: { ...asset.compression, compressed: false } };
    expect(splitCardOf(CARD, { owner: undefined, asset: plain })).toBeUndefined();
    expect(splitCardOf(CARD, { owner: undefined })).toBeUndefined();
  });

  it("confirms only a leaf the split owns undelegated and unlocked, in Collector Crypt's tree and collection", () => {
    const card = readCompressedCard(asset, proof, SHAPE);
    if (!card) throw new Error("the fixture reads");
    const ours = { ...card, owner: SPLIT, delegate: SPLIT };
    expect(compressedHandoverRefusal(ours, SPLIT)).toBeUndefined();
    expect(compressedHandoverRefusal(card, SPLIT)).toMatch(/does not own/);
    expect(compressedHandoverRefusal({ ...ours, delegate: WINNER }, SPLIT)).toMatch(/delegate/);
    expect(compressedHandoverRefusal({ ...ours, locked: true }, SPLIT)).toMatch(/frozen/);
    expect(compressedHandoverRefusal({ ...ours, tree: ANY }, SPLIT)).toMatch(/tree/);
    expect(compressedHandoverRefusal({ ...ours, collection: ANY }, SPLIT)).toMatch(/collection/);
    expect(compressedHandoverRefusal({ ...ours, collection: null }, SPLIT)).toMatch(/collection/);
  });
});

describe("handing a split's compressed Card over", () => {
  const read = () => {
    const card = readCompressedCard(asset, proof, SHAPE);
    if (!card) throw new Error("the fixture reads");
    return { ...card, owner: SPLIT, delegate: SPLIT };
  };

  it("confirms through confirm_delivery_compressed with the leaf as data and the proof as trailing read-only accounts", async () => {
    const server = await generateKeyPairSigner();
    const compressed = read();
    const instructions = await getConfirmDeliveryInstructions({
      server,
      split: SPLIT,
      card: { standard: "compressed", address: CARD, ruleSet: null },
      compressed,
      collection: ANY,
      winner: WINNER,
      answer: 1,
      deliverySignature: new Uint8Array(64),
      reimbursePool: ANY,
      ccPolicy: ANY,
      usdcMint: ANY,
    });
    expect(instructions).toHaveLength(2);
    const confirm = instructions[1];
    const accounts = confirm?.accounts ?? [];
    expect(accounts.slice(-6)).toEqual(
      compressed.proof.map((a) => ({ address: a, role: AccountRole.READONLY })),
    );
    const named = accounts.slice(0, -6).map((a) => a.address);
    expect(named).toEqual(
      expect.arrayContaining([COLLECTOR_CRYPT_TREE, COLLECTOR_CRYPT_TREE_CONFIG, WINNER]),
    );
    expect(named).not.toContain(CARD);
    const data = getConfirmDeliveryCompressedInstructionDataDecoder().decode(
      confirm?.data ?? new Uint8Array(),
    );
    expect(data.leaf).toMatchObject({ nonce: 161n, index: 161, flags: 0 });
    expect(data.answer).toBe(1);
  });

  it("refuses to build one without the Card's leaf and proof", async () => {
    await expect(
      getConfirmDeliveryInstructions({
        server: await generateKeyPairSigner(),
        split: SPLIT,
        card: { standard: "compressed", address: CARD, ruleSet: null },
        collection: ANY,
        winner: WINNER,
        answer: 1,
        deliverySignature: new Uint8Array(64),
        reimbursePool: ANY,
        ccPolicy: ANY,
        usdcMint: ANY,
      }),
    ).rejects.toThrow(/leaf and proof/);
  });

  it("releases a late one to the Treasury naming its real delegate and collection, Bubblegum's own address for none", async () => {
    const payer = await generateKeyPairSigner();
    const delegated = { ...read(), delegate: WINNER, collection: null };
    const [budget, release] = await getReleaseLateInstructions({
      payer,
      split: SPLIT,
      card: { standard: "compressed", address: CARD, ruleSet: null },
      compressed: delegated,
      collection: ANY,
      treasury: ANY,
    });
    expect(budget).toBeDefined();
    const named = (release?.accounts ?? []).map((a) => a.address);
    expect(named).toEqual(expect.arrayContaining([WINNER, BUBBLEGUM_PROGRAM_ADDRESS, COLLECTOR_CRYPT_TREE]));
    expect(named.slice(-6)).toEqual(delegated.proof);
    expect(
      getReleaseLateCompressedInstructionDataDecoder().decode(release?.data ?? new Uint8Array()).leaf.nonce,
    ).toBe(161n);
  });

  it("asks for the compute measured, and the split's table holds the tree, its config, the collection and the three programs", () => {
    expect(SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT.compressed).toBe(300_000);
    expect(getSplitHandoverTableAddresses(ANY)).toEqual(
      expect.arrayContaining([
        BUBBLEGUM_PROGRAM_ADDRESS,
        "mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW",
        "mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3",
        COLLECTOR_CRYPT_TREE,
        COLLECTOR_CRYPT_TREE_CONFIG,
        COLLECTOR_CRYPT_CORE_COLLECTION,
      ]),
    );
  });
});

describe("the DAS API over HTTP", () => {
  const answering =
    (status: number, body: unknown): typeof fetch =>
    async () =>
      new Response(JSON.stringify(body), { status });
  const card = address("3eoiZ9gED6v3BR9qczoZGRmk8t7TQdfbLeRysFJrmuHo");

  it("passes the API's result through, asking with the Card's id", async () => {
    let asked: unknown;
    const fetchFn: typeof fetch = async (_url, init) => {
      asked = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { id: card } }));
    };
    expect(await dasOverHttp("https://rpc.example", fetchFn)("getAsset", { id: card })).toEqual({ id: card });
    expect(asked).toMatchObject({ method: "getAsset", params: { id: card } });
  });

  it("reads a not-found answer as no Card, for an asset or its proof", async () => {
    for (const message of ["Asset Not Found", 'Database Error: RecordNotFound("Asset Proof Not Found")']) {
      const call = dasOverHttp("https://rpc.example", answering(200, { error: { code: -32000, message } }));
      expect(await call("getAssetProof", { id: card }), message).toBeNull();
    }
  });

  it("throws when the API cannot be asked: another error, an HTTP failure", async () => {
    const other = dasOverHttp(
      "https://rpc.example",
      answering(200, { error: { code: -32601, message: "Method not found" } }),
    );
    await expect(other("getAsset", { id: card })).rejects.toThrow(/Method not found/);
    const down = dasOverHttp("https://rpc.example", answering(503, {}));
    await expect(down("getAsset", { id: card })).rejects.toThrow(/503/);
  });
});
