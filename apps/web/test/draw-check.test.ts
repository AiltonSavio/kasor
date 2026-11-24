import { findPoolTokenAddress, getDrawInstructions } from "@card-margin/sdk";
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
};
const shown: ShownDraw = {
  player: PLAYER,
  card: CARD,
  termsVersion: DRAW_TERMS_VERSION,
  maxFee: 300_000n,
  minDeadline: 1_800_000_000n,
  principal: 30_000_000n,
  loanNumber: 12n,
};

const quote = {
  price: "51000000",
  expiresAt: 1_900_000_000,
  quoteId: "1",
  destinationOwner: "11111111111111111111111111111111",
  memo: "m",
  ed25519Instruction: { programId: "Ed25519SigVerify111111111111111111111111111", data: "AQAAAAAAAAA=" },
};

/** The SDK's own Draw instructions for `over`'s values, as one transaction in base64. */
async function transaction(over: Partial<ShownDraw> = {}, extra: Instruction[] = []) {
  const [playerToken] = await findAssociatedTokenPda({
    owner: PLAYER,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC,
  });
  const instructions = await getDrawInstructions({
    player: createNoopSigner(PLAYER),
    attestor: createNoopSigner(ATTESTOR),
    card: CARD,
    collection: COLLECTION,
    ccPolicy: POLICY,
    usdcMint: USDC,
    poolToken: await findPoolTokenAddress(USDC),
    playerToken,
    expectedLoanNumber: over.loanNumber ?? shown.loanNumber,
    termsVersion: over.termsVersion ?? shown.termsVersion,
    maxFee: over.maxFee ?? shown.maxFee,
    minDeadline: over.minDeadline ?? shown.minDeadline,
    principal: over.principal ?? shown.principal,
    quote,
    windowEnd: 1_800_100_000n,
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
