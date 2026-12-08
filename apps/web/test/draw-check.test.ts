import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  COLLECTOR_CRYPT_TREE_SHAPE,
  findPoolTokenAddress,
  getDrawCompressedInstructions,
  getDrawInstructions,
  getDrawPnftInstructions,
  readCompressedCard,
} from "@kasor/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, getTransferInstruction, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { beforeAll, describe, expect, it } from "vitest";
import { COLLECTION } from "../src/lib/config";
import {
  checkDrawTransaction,
  DRAW_TERMS_VERSION,
  type DrawCheckDeps,
  type ShownDraw,
} from "../src/lib/drawCheck";

const PLAYER = address("Fy7aSuHQqLqqTXnE3DWP9Pq5trq9QP6sDtrMYbi9rDYh");
const ATTESTOR = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
const OTHER = address("Gp3qFBgaqLwVgKdMr9d2oR3pNLQ5YdAkqf8WJw3MqkMG");
const CARD = address("6E5JbLHMfUKB863SaMbvUDfukQR97ZNwYYhifsNYixp4");
const USDC = address("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");

const deps: DrawCheckDeps = {
  config: { attestor: ATTESTOR, ccPolicy: POLICY, usdcMint: USDC },
  lookupTables: {},
  collection: COLLECTION,
};
const quote = {
  price: "51000000",
  expiresAt: 1_900_000_000,
  quoteId: "1",
  destinationOwner: "11111111111111111111111111111111",
  memo: "m",
  ed25519Instruction: { programId: "Ed25519SigVerify111111111111111111111111111", data: "AQAAAAAAAAA=" },
};

const WINDOW_END = 1_800_100_000n;
const shown: ShownDraw = {
  player: PLAYER,
  card: CARD,
  termsVersion: DRAW_TERMS_VERSION,
  maxFee: 300_000n,
  minDeadline: 1_800_000_000n,
  principal: 30_000_000n,
  loanNumber: 12n,
  windowEnd: WINDOW_END,
  quote,
};

async function transaction(
  over: Partial<ShownDraw> = {},
  extra: Instruction[] = [],
  over2: { quote?: typeof quote; windowEnd?: bigint; collection?: Address } = {},
) {
  const [playerToken] = await findAssociatedTokenPda({
    owner: PLAYER,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC,
  });
  const instructions = await getDrawInstructions({
    player: createNoopSigner(PLAYER),
    attestor: createNoopSigner(ATTESTOR),
    card: CARD,
    collection: over2.collection ?? COLLECTION,
    ccPolicy: POLICY,
    usdcMint: USDC,
    poolToken: await findPoolTokenAddress(USDC),
    playerToken,
    expectedLoanNumber: over.loanNumber ?? shown.loanNumber,
    termsVersion: over.termsVersion ?? shown.termsVersion,
    maxFee: over.maxFee ?? shown.maxFee,
    minDeadline: over.minDeadline ?? shown.minDeadline,
    principal: over.principal ?? shown.principal,
    quote: over2.quote ?? quote,
    windowEnd: over2.windowEnd ?? WINDOW_END,
  });
  const tx = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(createNoopSigner(PLAYER), m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw" as never, lastValidBlockHeight: 1n },
          m,
        ),
      (m) => appendTransactionMessageInstructions([...instructions, ...extra], m),
    ),
  );
  return Buffer.from(getTransactionEncoder().encode(tx)).toString("base64");
}

let ok: string;
beforeAll(async () => {
  ok = await transaction();
});

describe("the Draw is checked against what the ticket showed, before the wallet is asked", () => {
  it("accepts a Draw that is exactly the one built for what was shown", async () => {
    expect(await checkDrawTransaction(ok, shown, deps)).toEqual({ ok: true });
  });

  const cases: [string, Partial<ShownDraw>][] = [
    ["termsVersion", { termsVersion: 1 }],
    ["maxFee", { maxFee: 900_000n }],
    ["minDeadline", { minDeadline: 1_700_000_000n }],
    ["principal", { principal: 31_000_000n }],
    ["loanNumber", { loanNumber: 13n }],
  ];
  for (const [field, change] of cases) {
    it(`stops when only the ${field} differs, with a message and nothing signed`, async () => {
      const result = await checkDrawTransaction(await transaction(change), shown, deps);
      expect(result).toMatchObject({ ok: false, field });
      if (!result.ok) {
        expect(result.message).toMatch(/Nothing was signed/);
        expect(result.message).not.toMatch(/draw|reclaim|forfeit/i);
      }
    });
  }

  it("uses the Card's own collection: a Card of another collection is checked against that one, not a constant", async () => {
    const other = await transaction({}, [], { collection: OTHER });
    expect(await checkDrawTransaction(other, shown, deps)).toMatchObject({ ok: false, field: "accounts" });
    expect(await checkDrawTransaction(other, shown, { ...deps, collection: OTHER })).toEqual({ ok: true });
  });

  it("stops when the window end in the Draw is not the one shown", async () => {
    const result = await checkDrawTransaction(
      await transaction({}, [], { windowEnd: WINDOW_END + 3_600n }),
      shown,
      deps,
    );
    expect(result).toMatchObject({ ok: false, field: "windowEnd" });
  });

  const quoteChanges: [string, Partial<typeof quote>, string][] = [
    ["price", { price: "99000000" }, "quote"],
    ["expiry", { expiresAt: 1_900_000_001 }, "quote"],
    ["quote id", { quoteId: "2" }, "quote"],
    ["destination owner", { destinationOwner: "Gp3qFBgaqLwVgKdMr9d2oR3pNLQ5YdAkqf8WJw3MqkMG" }, "quote"],
    ["memo", { memo: "other" }, "quote"],
    [
      "Ed25519 data",
      { ed25519Instruction: { programId: quote.ed25519Instruction.programId, data: "AgAAAAAAAAA=" } },
      "verification",
    ],
  ];
  for (const [name, change, field] of quoteChanges) {
    it(`stops when the ${name} of the Quote differs from the one this page fetched`, async () => {
      const result = await checkDrawTransaction(
        await transaction({}, [], { quote: { ...quote, ...change } }),
        shown,
        deps,
      );
      expect(result).toMatchObject({ ok: false, field });
    });
  }

  it("stops a Draw that also moves the Player's USDC", async () => {
    const [playerToken] = await findAssociatedTokenPda({
      owner: PLAYER,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC,
    });
    const [otherToken] = await findAssociatedTokenPda({
      owner: OTHER,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC,
    });
    const drain = getTransferInstruction({
      source: playerToken,
      destination: otherToken,
      authority: createNoopSigner(PLAYER),
      amount: 1_000_000_000n,
    });
    const result = await checkDrawTransaction(await transaction({}, [drain]), shown, deps);
    expect(result).toMatchObject({ ok: false, field: "instructions" });
    if (!result.ok) expect(result.message).toMatch(/does more than borrow/);
  });

  it("stops when the Config names another Attestor than the one that signed", async () => {
    const other = { ...deps, config: { ...deps.config, attestor: OTHER as Address } };
    expect(await checkDrawTransaction(ok, shown, other)).toMatchObject({ ok: false, field: "signers" });
  });

  it("stops on a transaction that cannot be read", async () => {
    expect(await checkDrawTransaction("AAAA", shown, deps)).toMatchObject({
      ok: false,
      field: "transaction",
    });
  });
});

describe("a pNFT Card's Draw is checked by the same function, as a draw_pnft", () => {
  async function pnftTransaction() {
    const [playerToken] = await findAssociatedTokenPda({
      owner: PLAYER,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC,
    });
    const instructions = await getDrawPnftInstructions({
      player: createNoopSigner(PLAYER),
      attestor: createNoopSigner(ATTESTOR),
      card: CARD,
      ccPolicy: POLICY,
      usdcMint: USDC,
      playerToken,
      expectedLoanNumber: shown.loanNumber,
      termsVersion: shown.termsVersion,
      maxFee: shown.maxFee,
      minDeadline: shown.minDeadline,
      principal: shown.principal,
      quote,
      windowEnd: WINDOW_END,
    });
    const tx = compileTransaction(
      pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(createNoopSigner(PLAYER), m),
        (m) =>
          setTransactionMessageLifetimeUsingBlockhash(
            { blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw" as never, lastValidBlockHeight: 1n },
            m,
          ),
        (m) => appendTransactionMessageInstructions(instructions, m),
      ),
    );
    return Buffer.from(getTransactionEncoder().encode(tx)).toString("base64");
  }

  it("accepts a draw_pnft for a pNFT Card, and refuses it when the Card is read as Core", async () => {
    const pnft = await pnftTransaction();
    expect(await checkDrawTransaction(pnft, shown, { ...deps, standard: "pnft" })).toEqual({ ok: true });
    expect(await checkDrawTransaction(pnft, shown, deps)).toMatchObject({ ok: false, field: "instructions" });
  });

  it("refuses a plain draw for a pNFT Card", async () => {
    expect(await checkDrawTransaction(ok, shown, { ...deps, standard: "pnft" })).toMatchObject({
      ok: false,
      field: "instructions",
    });
  });
});

describe("a compressed Card's Draw, checked before the Player signs", () => {
  const leafOf = () => {
    const answer = (name: string) =>
      JSON.parse(
        readFileSync(
          fileURLToPath(new URL(`../../../programs/kasor/tests/fixtures/cnft/${name}.json`, import.meta.url)),
          "utf8",
        ),
      ).result;
    const read = readCompressedCard(
      answer("das_get_asset"),
      answer("das_get_asset_proof"),
      COLLECTOR_CRYPT_TREE_SHAPE,
    );
    if (!read) throw new Error("the fixture's DAS answers do not read");
    return read;
  };

  async function compressedTransaction() {
    const leaf = leafOf();
    const [playerToken] = await findAssociatedTokenPda({
      owner: PLAYER,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC,
    });
    const instructions = await getDrawCompressedInstructions({
      player: createNoopSigner(PLAYER),
      attestor: createNoopSigner(ATTESTOR),
      card: leaf,
      ccPolicy: POLICY,
      usdcMint: USDC,
      playerToken,
      expectedLoanNumber: shown.loanNumber,
      termsVersion: shown.termsVersion,
      maxFee: shown.maxFee,
      minDeadline: shown.minDeadline,
      principal: shown.principal,
      quote,
      windowEnd: WINDOW_END,
    });
    const tx = compileTransaction(
      pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(createNoopSigner(PLAYER), m),
        (m) =>
          setTransactionMessageLifetimeUsingBlockhash(
            { blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw" as never, lastValidBlockHeight: 1n },
            m,
          ),
        (m) => appendTransactionMessageInstructions(instructions, m),
      ),
    );
    return { leaf, base64: Buffer.from(getTransactionEncoder().encode(tx)).toString("base64") };
  }

  it("accepts the draw_compressed for the Card shown, and refuses it read as any other standard", async () => {
    const { leaf, base64 } = await compressedTransaction();
    const forCard = { ...shown, card: leaf.card };
    expect(await checkDrawTransaction(base64, forCard, { ...deps, standard: "compressed" })).toEqual({
      ok: true,
    });
    for (const standard of ["core", "pnft", "legacy"] as const)
      expect(await checkDrawTransaction(base64, forCard, { ...deps, standard })).toMatchObject({ ok: false });
    expect(
      await checkDrawTransaction(base64, { ...forCard, principal: 1n }, { ...deps, standard: "compressed" }),
    ).toMatchObject({ ok: false, field: "principal" });
  });
});
