import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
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

export const DEVNET_USDC = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
export const DEVNET_TREASURY = address("9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq");
export const BLOCKHASH = "3oEXRJPtoJbfxHgPPx7A1XAH38auGd7GdE2spxMprhNr" as Blockhash;
const COMPUTE = address("ComputeBudget111111111111111111111111111111");
const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export type IssuedPack = {
  /** The payment as the vault answers it: signed by its wallet, not yet by the Player. */
  bytes: Uint8Array;
  memo: string;
  vault: KeyPairSigner;
  player: KeyPairSigner;
  source: Address;
};

/** A Pack payment shaped like the vault's own, for wallets whose keys the test holds. */
export async function issuedPack(
  options: { memo?: string; amount?: bigint; player?: KeyPairSigner } = {},
): Promise<IssuedPack> {
  const vault = await generateKeyPairSigner();
  const player = options.player ?? (await generateKeyPairSigner());
  const memo = options.memo ?? "cc-11111111-2222-4333-8444-555555555555";
  const [source] = await findAssociatedTokenPda({
    owner: player.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: DEVNET_USDC,
  });
  const transfer = new Uint8Array(10);
  transfer[0] = 12;
  new DataView(transfer.buffer).setBigUint64(1, options.amount ?? 25_000_000n, true);
  transfer[9] = 6;
  const instructions: Instruction[] = [
    { programAddress: COMPUTE, data: Uint8Array.from([2, 0x80, 0x38, 1, 0]) },
    { programAddress: MEMO, data: new TextEncoder().encode(`${memo}:open:v22585:${"c".repeat(65)}`) },
    {
      programAddress: TOKEN_PROGRAM_ADDRESS,
      data: transfer,
      accounts: [
        { address: source, role: AccountRole.WRITABLE },
        { address: DEVNET_USDC, role: AccountRole.READONLY },
        { address: DEVNET_TREASURY, role: AccountRole.WRITABLE },
        { address: player.address, role: AccountRole.READONLY_SIGNER },
        { address: player.address, role: AccountRole.READONLY_SIGNER },
      ],
    },
    { programAddress: COMPUTE, data: Uint8Array.from([3, 0x20, 0x4e, 0, 0, 0, 0, 0, 0]) },
  ];
  const message = pipe(
    createTransactionMessage({ version: "legacy" }),
    (m) => setTransactionMessageFeePayer(vault.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: BLOCKHASH, lastValidBlockHeight: 1n }, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const signed = await partiallySignTransaction([vault.keyPair], compileTransaction(message));
  return { bytes: new Uint8Array(getTransactionEncoder().encode(signed)), memo, vault, player, source };
}

/** The same bytes with every listed signer's signature added. */
export async function signedBy(bytes: Uint8Array, signers: KeyPairSigner[]): Promise<Uint8Array> {
  const signed = await partiallySignTransaction(
    signers.map((s) => s.keyPair),
    getTransactionDecoder().decode(bytes),
  );
  return new Uint8Array(getTransactionEncoder().encode(signed));
}
