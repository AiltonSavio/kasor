import { getDrawInstructionAsync } from "@card-margin/sdk";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkDrawTransaction, DRAW_TERMS_VERSION, type ShownDraw } from "../src/lib/drawCheck";

const PLAYER = address("Fy7aSuHQqLqqTXnE3DWP9Pq5trq9QP6sDtrMYbi9rDYh");
const ATTESTOR = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
const OTHER = address("Gp3qFBgaqLwVgKdMr9d2oR3pNLQ5YdAkqf8WJw3MqkMG");
const USDC = address("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

const shown: ShownDraw = {
  player: PLAYER,
  termsVersion: DRAW_TERMS_VERSION,
  maxFee: 300_000n,
  minDeadline: 1_800_000_000n,
  principal: 30_000_000n,
  loanNumber: 12n,
};

/** A real Draw instruction encoded by the SDK, inside a real v0 transaction, as base64; `over` changes one signed field. */
async function drawTransaction(over: Partial<ShownDraw> = {}) {
  const player = createNoopSigner(over.player ?? PLAYER);
  const draw = await getDrawInstructionAsync({
    player,
    attestor: createNoopSigner(ATTESTOR),
    card: OTHER,
    collection: OTHER,
    ccPolicy: OTHER,
    usdcMint: USDC,
    poolToken: OTHER,
    playerToken: OTHER,
    claimToken: OTHER,
    expectedLoanNumber: over.loanNumber ?? shown.loanNumber,
    termsVersion: over.termsVersion ?? shown.termsVersion,
    maxFee: over.maxFee ?? shown.maxFee,
    minDeadline: over.minDeadline ?? shown.minDeadline,
    principal: over.principal ?? shown.principal,
    quote: { price: 51_000_000n, expiresAt: 1_900_000_000n, quoteId: 1n, destinationOwner: OTHER, memo: "m" },
    windowEnd: 1_800_100_000n,
    ed25519IxIndex: 1,
  });
  const tx = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(player, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw" as never, lastValidBlockHeight: 1n },
          m,
        ),
      (m) => appendTransactionMessageInstructions([draw], m),
    ),
  );
  return Buffer.from(getTransactionEncoder().encode(tx)).toString("base64");
}

describe("the Draw is checked against what the ticket showed, before the wallet is asked", () => {
  it("accepts a Draw that says what was shown", async () => {
    expect(checkDrawTransaction(await drawTransaction(), shown)).toEqual({ ok: true });
  });

  const cases: [keyof ShownDraw, Partial<ShownDraw>][] = [
    ["termsVersion", { termsVersion: 1 }],
    ["maxFee", { maxFee: 900_000n }],
    ["minDeadline", { minDeadline: 1_700_000_000n }],
    ["principal", { principal: 31_000_000n }],
    ["loanNumber", { loanNumber: 13n }],
    ["player", { player: OTHER }],
  ];
  for (const [field, change] of cases) {
    it(`stops when only the ${field} differs, with a message and nothing signed`, async () => {
      const result = checkDrawTransaction(await drawTransaction(change), shown);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.field).toBe(field);
        expect(result.message).toMatch(/Nothing was signed/);
        expect(result.message).not.toMatch(/draw|reclaim|forfeit/i);
      }
    });
  }

  it("stops on a transaction that cannot be read", () => {
    const result = checkDrawTransaction("AAAA", shown);
    expect(result).toMatchObject({ ok: false, field: "transaction" });
  });
});
