// What a pack payment must look like before a Player is asked to sign it (ticket 61). Collector Crypt builds and
// pre-signs the transaction; this reads every byte the Player's signature would authorise and refuses anything but the one
// shape captured on devnet (61/facts-e1-e7.md): compute budget, Memo "<memo>:open", one transferChecked of the pack's
// price in USDC from the Player to Collector Crypt's treasury, compute budget.
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  address,
  getBase58Decoder,
  getBase58Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";

export type PackTemplate = {
  /** Collector Crypt's wallet for this network: the fee payer of every pack. */
  feePayer: string;
  usdcMint: string;
  /** Token accounts a pack may pay into. Empty on a network where none has been captured: every pack is refused. */
  treasuries: readonly string[];
};

export type PackMessage = {
  ok: true;
  memo: string;
  /** The payment's signature: the fee payer's, present before the Player signs. */
  signature: string;
  messageHash: string;
  blockhash: string;
  amount: number;
  mint: string;
  destination: string;
  player: string;
  playerSigned: boolean;
};
export type PackCheck = PackMessage | { ok: false; reason: string };

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const MEMO_OPEN = /^(cc-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):open$/;
const TRANSFER_CHECKED = 12;
const USDC_DECIMALS = 6;
const ED25519_SPKI = Buffer.from("302a300506032b6570032100", "hex");

const base58 = getBase58Decoder();
const no = (reason: string): PackCheck => ({ ok: false, reason });

function verifies(signature: Uint8Array, message: Uint8Array, signer: string): boolean {
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI, Buffer.from(getBase58Encoder().encode(signer))]),
    format: "der",
    type: "spki",
  });
  return verify(null, message, key, signature);
}

function decode(bytes: Uint8Array) {
  const tx = getTransactionDecoder().decode(bytes);
  const messageBytes = new Uint8Array(tx.messageBytes);
  return { messageBytes, signatures: Object.entries(tx.signatures) as [string, Uint8Array | null][] };
}

export function messageHashOf(bytes: Uint8Array): string {
  return createHash("sha256").update(decode(bytes).messageBytes).digest("hex");
}

/** Every required signature is present and is a signature of this message. False for bytes that do not decode. */
export function signaturesVerify(bytes: Uint8Array): boolean {
  try {
    const { messageBytes, signatures } = decode(bytes);
    return (
      signatures.length > 0 &&
      signatures.every(([signer, sig]) => sig !== null && verifies(sig, messageBytes, signer))
    );
  } catch {
    return false;
  }
}

/**
 * The message itself, whoever has signed it: used when a pack is issued and when a payment found on chain is adopted.
 * With `expected`, the Player and the price must match too.
 */
export async function checkPackMessage(
  bytes: Uint8Array,
  template: PackTemplate,
  expected: { player?: string; price?: number } = {},
): Promise<PackCheck> {
  let decoded: ReturnType<typeof decode>;
  let message: ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
  try {
    decoded = decode(bytes);
    message = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes);
  } catch {
    return no("the transaction does not decode");
  }
  if (message.version !== "legacy") return no("the message is not a legacy message");
  const accounts = message.staticAccounts as readonly string[];
  const { header, instructions } = message;
  if (
    header.numSignerAccounts !== 2 ||
    header.numReadonlySignerAccounts !== 1 ||
    decoded.signatures.length !== 2
  ) {
    return no("the required signers are not exactly the fee payer and the Player");
  }
  const [[feePayer, feePayerSignature], [player, playerSignature]] = decoded.signatures as [
    [string, Uint8Array | null],
    [string, Uint8Array | null],
  ];
  if (feePayer !== template.feePayer) return no("the fee payer is not Collector Crypt's wallet");
  if (expected.player !== undefined && player !== expected.player) {
    return no("the second signer is not the Player");
  }
  if (!feePayerSignature || !verifies(feePayerSignature, decoded.messageBytes, feePayer)) {
    return no("Collector Crypt's signature is missing or is not a signature of this message");
  }

  if (instructions.length !== 4)
    return no(`the transaction has ${instructions.length} instructions, not four`);
  const program = (i: number) => accounts[instructions[i]?.programAddressIndex ?? -1];
  const expectedPrograms = [COMPUTE_BUDGET, MEMO_PROGRAM, TOKEN_PROGRAM_ADDRESS as string, COMPUTE_BUDGET];
  for (const [i, want] of expectedPrograms.entries()) {
    if (program(i) !== want) return no(`instruction ${i + 1} calls the wrong program`);
  }
  const [budgetA, memoIx, transferIx, budgetB] = instructions;
  if (budgetA?.accountIndices?.length || budgetB?.accountIndices?.length || memoIx?.accountIndices?.length) {
    return no("a compute budget or memo instruction names accounts");
  }

  // set-compute-unit-limit (2, u32) first, set-compute-unit-price (3, u64) last, as captured
  const [limitData, priceData] = [budgetA?.data ?? new Uint8Array(), budgetB?.data ?? new Uint8Array()];
  if (limitData.length !== 5 || limitData[0] !== 2 || priceData.length !== 9 || priceData[0] !== 3) {
    return no("a compute budget instruction is not the one a pack carries");
  }

  const memoText = Buffer.from(memoIx?.data ?? new Uint8Array()).toString("utf8");
  const memo = MEMO_OPEN.exec(memoText)?.[1];
  if (!memo) return no("the memo is not a pack memo ending in :open");

  const data = transferIx?.data ?? new Uint8Array();
  if (data.length !== 10 || data[0] !== TRANSFER_CHECKED) return no("the transfer is not a transferChecked");
  if (data[9] !== USDC_DECIMALS) return no("the transfer does not use six decimals");
  const raw = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(1, true);
  if (raw > BigInt(Number.MAX_SAFE_INTEGER)) return no("the transfer amount is out of range");
  const amount = Number(raw);
  const named = (transferIx?.accountIndices ?? []).map((i) => accounts[i]);
  if (named.length !== 4 && named.length !== 5) return no("the transfer names the wrong number of accounts");
  const [source, mint, destination, authority, extra] = named;
  if (mint !== template.usdcMint) return no("the transfer's mint is not this network's USDC");
  if (authority !== player || (extra !== undefined && extra !== player)) {
    return no("the transfer's authority is not the Player");
  }
  if (!destination || !template.treasuries.includes(destination)) {
    return no("the transfer does not pay a known Collector Crypt treasury account");
  }
  const [playerUsdc] = await findAssociatedTokenPda({
    owner: address(player),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: address(template.usdcMint),
  });
  if (source !== playerUsdc) return no("the transfer's source is not the Player's USDC account");
  if (expected.price !== undefined && amount !== expected.price) {
    return no(`the transfer amount ${amount} is not the pack's price ${expected.price}`);
  }

  return {
    ok: true,
    memo,
    signature: base58.decode(feePayerSignature),
    messageHash: createHash("sha256").update(decoded.messageBytes).digest("hex"),
    blockhash: message.lifetimeToken,
    amount,
    mint,
    destination,
    player,
    playerSigned: playerSignature !== null,
  };
}

/** A pack as Collector Crypt hands it out: the message checks, the memo of the answer, and nobody but them has signed. */
export async function checkIssuedPack(
  bytes: Uint8Array,
  memo: string,
  template: PackTemplate,
  expected: { player: string; price: number },
): Promise<PackCheck> {
  const checked = await checkPackMessage(bytes, template, expected);
  if (!checked.ok) return checked;
  if (checked.memo !== memo) return no("the transaction's memo is not the memo of the answer");
  if (checked.playerSigned) return no("the Player's signature is already present");
  return checked;
}

/**
 * Whether these bytes carry a pack memo ("cc-<uuid>:open") in any instruction. Such bytes are a pack payment whatever
 * else is known about them, and are never handled as anything else.
 */
export function carriesPackMemo(bytes: Uint8Array): boolean {
  try {
    const message = getCompiledTransactionMessageDecoder().decode(decode(bytes).messageBytes);
    if (message.version !== "legacy" && message.version !== 0) return false;
    return message.instructions.some((ix) =>
      MEMO_OPEN.test(Buffer.from(ix.data ?? new Uint8Array()).toString("utf8")),
    );
  } catch {
    return false;
  }
}
