// Pack transactions built for tests, signed by a stand-in for Collector Crypt's wallet, in the exact shape captured on
// devnet (test/fixtures/pack-tx-e1.json), plus the Card-sending transaction a delivery check reads.
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase58Decoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import type { PackTemplate } from "@/server/purchases/packTx";

export const MINT = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
export const TREASURY = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq";
export const COMPUTE = address("ComputeBudget111111111111111111111111111111");
export const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const SYSTEM = address("11111111111111111111111111111111");
const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const fromBase64 = (text: string) => new Uint8Array(Buffer.from(text, "base64"));

let memoCount = 0;
export const newMemo = () => `cc-${String(++memoCount).padStart(8, "0")}-2222-4333-8444-555555555555`;

export type BuildOptions = {
  version?: 0 | "legacy";
  change?: (ixs: Instruction[]) => Instruction[];
  amount?: bigint;
  memo?: string;
  blockhash?: string;
};

/** A stand-in for Collector Crypt: builds and pre-signs packs for any Player. */
export async function packFactory() {
  const feePayer = await generateKeyPairSigner();
  const template: PackTemplate = { feePayer: feePayer.address, usdcMint: MINT, treasuries: [TREASURY] };

  async function build(player: Address, options: BuildOptions = {}) {
    const [source] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: address(MINT),
    });
    const transfer = new Uint8Array(10);
    transfer[0] = 12;
    new DataView(transfer.buffer).setBigUint64(1, options.amount ?? 50_000_000n, true);
    transfer[9] = 6;
    const account = (a: Address, role: AccountRole) => ({ address: a, role });
    const memo = options.memo ?? newMemo();
    const base: Instruction[] = [
      { programAddress: COMPUTE, data: Uint8Array.from([2, 0x80, 0x38, 1, 0]) },
      { programAddress: MEMO, data: new TextEncoder().encode(`${memo}:open`) },
      {
        programAddress: TOKEN_PROGRAM_ADDRESS,
        data: transfer,
        accounts: [
          account(source, AccountRole.WRITABLE),
          account(address(MINT), AccountRole.READONLY),
          account(address(TREASURY), AccountRole.WRITABLE),
          account(player, AccountRole.READONLY_SIGNER),
          account(player, AccountRole.READONLY_SIGNER),
        ],
      },
      { programAddress: COMPUTE, data: Uint8Array.from([3, 0x20, 0x4e, 0, 0, 0, 0, 0, 0]) },
    ];
    // a different blockhash per pack keeps every message, and so every signature, distinct
    const blockhash =
      options.blockhash ?? getBase58Decoder().decode(crypto.getRandomValues(new Uint8Array(32)));
    const message = pipe(
      createTransactionMessage({ version: options.version ?? "legacy" }),
      (m) => setTransactionMessageFeePayer(feePayer.address, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: blockhash as never, lastValidBlockHeight: 1n },
          m,
        ),
      (m) => appendTransactionMessageInstructions(options.change ? options.change(base) : base, m),
    );
    const signed = await partiallySignTransaction([feePayer.keyPair], compileTransaction(message));
    return {
      memo,
      transaction: base64(new Uint8Array(getTransactionEncoder().encode(signed))),
      blockhash: String(blockhash),
    };
  }

  return { template, feePayer: feePayer.address as string, build };
}

export async function newPlayer(): Promise<KeyPairSigner> {
  return generateKeyPairSigner();
}

/** The Player's wallet signs the pack it was handed. */
export async function signAs(player: KeyPairSigner, transaction: string): Promise<string> {
  const signed = await partiallySignTransaction(
    [player.keyPair],
    getTransactionDecoder().decode(fromBase64(transaction)),
  );
  return base64(new Uint8Array(getTransactionEncoder().encode(signed)));
}

/** A Card-sending transaction as `getTransaction` (jsonParsed) returns it, in the captured Core shape. */
export function sendTransaction(options: {
  memo: string;
  card: string;
  wallet: string;
  feePayer: string;
  slot?: number;
  err?: unknown;
}) {
  return {
    slot: options.slot ?? 2000,
    meta: { err: options.err ?? null, innerInstructions: [], preTokenBalances: [], postTokenBalances: [] },
    transaction: {
      message: {
        accountKeys: [
          { pubkey: options.feePayer, signer: true, writable: true },
          { pubkey: "Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z", signer: true, writable: false },
        ],
        instructions: [
          { programId: COMPUTE as string, accounts: [], data: "HnkkG7" },
          {
            programId: CORE,
            accounts: [options.card, "collection", options.feePayer, "authority", options.wallet, CORE, CORE],
            data: "24o",
          },
          {
            programId: MEMO as string,
            program: "spl-memo",
            parsed: `${options.memo}:send:r${"ab".repeat(32)}`,
          },
          { programId: COMPUTE as string, accounts: [], data: "3JrxZcfW2vzj" },
        ],
      },
    },
  };
}

/** A well-formed `openPack` answer. */
export function openAnswer(card: string, sendSignature: string, name = "2024 #013 Portgas D. Ace PSA 9 J") {
  return {
    success: true,
    transactionSignature: sendSignature,
    nft_address: card,
    nftWon: {
      id: card,
      content: { metadata: { name }, files: [{ cc_cdn: `https://img/${card}` }], links: {} },
    },
    insuredValue: 35,
    rarity: "Common",
  };
}
