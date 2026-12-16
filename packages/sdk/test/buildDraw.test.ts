import { readFileSync } from "node:fs";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  type Instruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { describe, expect, it } from "vitest";
import {
  BUNDLE_COMPUTE_UNIT_LIMIT,
  buildDraw,
  findPoolTokenAddress,
  getDrawCompressedInstructions,
  getDrawInstructions,
  getDrawLegacyInstructions,
  getDrawPnftInstructions,
  getJoinSplitInstructionAsync,
  readCompressedCard,
  STANDARD_COMPRESSED,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TERMS_VERSION,
  verifyDrawTransaction,
} from "../src";

const das = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../programs/kasor/tests/fixtures/cnft/${name}.json`, import.meta.url),
      "utf8",
    ),
  ).result;
const leaf = readCompressedCard(das("das_get_asset"), das("das_get_asset_proof"), {
  depth: 20,
  canopyDepth: 14,
});
if (!leaf) throw new Error("Unreadable compressed fixture");
const usdcMint = address("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const quote = {
  price: "51000000",
  expiresAt: 1900000000,
  quoteId: "1",
  destinationOwner: "11111111111111111111111111111111",
  memo: "memo",
  ed25519Instruction: { programId: "Ed25519SigVerify111111111111111111111111111", data: "AQAAAAAAAAA=" },
};
describe.each([false, true])("with seat %s", (seat) => {
  it.each(["core", "pnft", "legacy", "compressed"] as const)(
    "compiles the same %s message and passes the independent signing check",
    async (standard) => {
      const key = async () => (await generateKeyPairSigner()).address;
      const player = createNoopSigner(await key());
      const attestor = createNoopSigner(await key());
      const collection = await key();
      const card = standard === "compressed" ? leaf.card : await key();
      const ccPolicy = await key();
      const [playerToken] = await findAssociatedTokenPda({
        owner: player.address,
        mint: usdcMint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      });
      const split = seat ? { split: await key(), answer: 1 } : undefined;
      const terms = {
        principal: 30000000n,
        expectedLoanNumber: 12n,
        termsVersion: TERMS_VERSION,
        maxFee: 300000n,
        minDeadline: 1800000000n,
        windowEnd: 1800100000n,
      };
      const input = {
        player,
        attestor,
        card,
        ccPolicy,
        usdcMint,
        playerToken,
        ...terms,
        quote,
        ...(seat ? { computeUnitLimit: BUNDLE_COMPUTE_UNIT_LIMIT } : {}),
      };
      const join = async () => {
        if (!split) return [];
        const [escrow] = await findAssociatedTokenPda({
          owner: split.split,
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
          mint: usdcMint,
        });
        return [
          await getJoinSplitInstructionAsync({
            ...split,
            player,
            escrow,
            playerToken,
            usdcMint,
            price: terms.principal,
          }),
        ];
      };
      const tables = async () => ({ [await key()]: [ccPolicy, usdcMint] });
      const lookupTables = await tables(),
        pnftLookupTables = await tables(),
        compressedLookupTables = await tables();
      const lookup =
        standard === "compressed"
          ? compressedLookupTables
          : standard === "core"
            ? lookupTables
            : pnftLookupTables;
      const compile = (instructions: Instruction[], table: typeof lookup | undefined) =>
        compileTransaction(
          pipe(
            createTransactionMessage({ version: 0 }),
            (m) => setTransactionMessageFeePayerSigner(player, m),
            (m) =>
              setTransactionMessageLifetimeUsingBlockhash(
                {
                  blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw" as never,
                  lastValidBlockHeight: 1n,
                },
                m,
              ),
            (m) => appendTransactionMessageInstructions(instructions, m),
            (m) => compressTransactionMessageUsingAddressLookupTables(m, table ?? {}),
          ),
        );
      const before =
        standard === "compressed"
          ? await getDrawCompressedInstructions({ ...input, card: leaf })
          : standard === "legacy"
            ? await getDrawLegacyInstructions(input)
            : standard === "pnft"
              ? await getDrawPnftInstructions(input)
              : await getDrawInstructions({
                  ...input,
                  collection,
                  poolToken: await findPoolTokenAddress(usdcMint),
                });
      const eligible: Parameters<typeof buildDraw>[1] =
        standard === "compressed"
          ? { standard, leaf }
          : standard === "core"
            ? { standard, collection }
            : { standard };
      const built = await buildDraw(input, eligible, {
        lookupTables,
        pnftLookupTables,
        compressedLookupTables,
      });
      const tx = compile([...built.instructions, ...(await join())], built.tables);
      expect(tx.messageBytes).toEqual(compile([...before, ...(await join())], lookup).messageBytes);
      expect(
        await verifyDrawTransaction(tx, {
          ...terms,
          split,
          player: player.address,
          attestor: attestor.address,
          card,
          ccPolicy,
          usdcMint,
          lookupTables: lookup,
          ...(standard === "core"
            ? { collection }
            : {
                standard:
                  standard === "compressed"
                    ? STANDARD_COMPRESSED
                    : standard === "legacy"
                      ? STANDARD_LEGACY
                      : STANDARD_PNFT,
              }),
          quote: {
            price: 51000000n,
            expiresAt: 1900000000n,
            quoteId: 1n,
            destinationOwner: address(quote.destinationOwner),
            memo: quote.memo,
            ed25519Data: quote.ed25519Instruction.data,
          },
        }),
      ).toEqual({ ok: true });
    },
  );
});
