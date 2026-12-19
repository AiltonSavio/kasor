import { createHash, createPublicKey, verify } from "node:crypto";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  AccountRole,
  address,
  getBase58Decoder,
  getBase58Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type ReadonlyUint8Array,
} from "@solana/kit";
import {
  issuedPayment,
  MEMO_PROGRAM,
  type PaymentIn,
  paymentIn,
  sameInstruction,
  type TableEntries,
} from "@/lib/composedPayment";

export type PackTemplate = {
  feePayer: string;
  usdcMint: string;
  treasuries: readonly string[];
};

export type PackMessage = {
  ok: true;
  memo: string;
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
/**
 * A pack's memo: its id, `:open`, and since December 2026 on devnet a version and a hash (`:open:v22142:cd6d…`). The id's
 * prefix names who sold the pack: `cc-` on Collector Crypt's own site, a partner's own on mainnet (`jupiter-`, `trust-`).
 */
const MEMO_OPEN =
  /^([a-z0-9]+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):open(?::v\d+:[0-9a-f]+)?$/;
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

/** A Pack's transfer: `transferChecked` of USDC from the Player's own USDC account to a treasury of the vault. */
async function paidTransfer(
  data: ReadonlyUint8Array,
  named: readonly (string | undefined)[],
  template: PackTemplate,
  player: string,
): Promise<{ amount: number; mint: string; destination: string } | { reason: string }> {
  const no = (reason: string) => ({ reason });
  if (data.length !== 10 || data[0] !== TRANSFER_CHECKED) return no("the transfer is not a transferChecked");
  if (data[9] !== USDC_DECIMALS) return no("the transfer does not use six decimals");
  const raw = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(1, true);
  if (raw > BigInt(Number.MAX_SAFE_INTEGER)) return no("the transfer amount is out of range");
  const amount = Number(raw);
  if (named.length !== 4 && named.length !== 5) return no("the transfer names the wrong number of accounts");
  const [source, mint, destination, authority, extra] = named;
  if (mint !== template.usdcMint) return no("the transfer's mint is not this network's USDC");
  if (authority !== player || (extra !== undefined && extra !== player)) {
    return no("the transfer's authority is not the Player");
  }
  if (!destination || !template.treasuries.includes(destination)) {
    return no("the transfer does not pay a known treasury account of the vault");
  }
  const [playerUsdc] = await findAssociatedTokenPda({
    owner: address(player),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: address(template.usdcMint),
  });
  if (source !== playerUsdc) return no("the transfer's source is not the Player's USDC account");
  return { amount, mint, destination };
}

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
  if (feePayer !== template.feePayer) return no("the fee payer is not the vault's wallet");
  if (expected.player !== undefined && player !== expected.player) {
    return no("the second signer is not the Player");
  }
  if (!feePayerSignature || !verifies(feePayerSignature, decoded.messageBytes, feePayer)) {
    return no("the vault's signature is missing or is not a signature of this message");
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
  if (!memo) return no("the memo is not a pack memo: an id, :open, and at most a version");

  const paid = await paidTransfer(
    transferIx?.data ?? new Uint8Array(),
    (transferIx?.accountIndices ?? []).map((i) => accounts[i]),
    template,
    player,
  );
  if ("reason" in paid) return no(paid.reason);
  const { amount, mint, destination } = paid;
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

export type ComposedCheck =
  | { ok: true; signature: string; messageHash: string; blockhash: string }
  | { ok: false; check: string; reason: string };

const NOT_THE_PLAYERS = "the Player is not the transaction's only signer and fee payer";

/** The Player's signature on a composed payment whose one signer, paying its fee, is the Player. */
function composedSignature(
  bytes: Uint8Array,
  found: Extract<PaymentIn, { ok: true }>,
  player: string,
): { check: string; reason: string } | { signature: string; messageHash: string } {
  if (found.feePayer !== player) return { check: "signers", reason: NOT_THE_PLAYERS };
  if (found.signers.length !== 1 || found.signers[0] !== player)
    return { check: "extra-signer", reason: NOT_THE_PLAYERS };
  // A fee payer the message marks read-only is refused by the chain, and would hold the Purchase until it expired.
  if (found.transfer.accounts?.[3]?.role !== AccountRole.WRITABLE_SIGNER)
    return { check: "fee-payer", reason: "the Player does not sign as the fee payer" };
  const { messageBytes, signatures } = decode(bytes);
  const signature = signatures[0]?.[1];
  if (!signature || !verifies(signature, messageBytes, player))
    return {
      check: "signature",
      reason: "the Player's signature is missing or is not a signature of this message",
    };
  return {
    signature: base58.decode(signature),
    messageHash: createHash("sha256").update(messageBytes).digest("hex"),
  };
}

/**
 * A Pack payment Kasor composed (a swap's instructions around the Pack's payment) against the payment the vault issued
 * for that Pack. It passes only when the Player alone signed it and it holds the issued memo, as its only memo, and the
 * issued transfer straight after it, so a transaction that lands pays the vault exactly what the vault's own would have.
 * A wallet may load the pair's accounts from the transaction's lookup tables: `tables` is what the chain holds in them, read
 * by the caller, and the pair is checked as the chain will read it.
 */
export function checkComposedPack(
  bytes: Uint8Array,
  issued: Uint8Array,
  tables: TableEntries = {},
): ComposedCheck {
  const refuse = (check: string, reason: string): ComposedCheck => ({ ok: false, check, reason });
  let wanted: ReturnType<typeof issuedPayment>;
  try {
    wanted = issuedPayment(issued);
  } catch {
    return refuse("issued", "the issued payment could not be read");
  }
  const found = paymentIn(bytes, tables);
  if (!found.ok) return refuse(found.check, found.reason);
  // Said first: another wallet's payment for its own Pack differs in every account, and this is the reason to read.
  if (found.feePayer !== wanted.player) return refuse("signers", NOT_THE_PLAYERS);
  if (!sameInstruction(wanted.memo, found.memo, wanted.player))
    return refuse("memo", "the memo is not the memo of the issued payment");
  if (!sameInstruction(wanted.transfer, found.transfer, wanted.player))
    return refuse("transfer", "the transfer is not the transfer of the issued payment");
  // The vault's own payment expires with its blockhash, and the vault may let go of the Pack then.
  if (found.blockhash !== wanted.blockhash)
    return refuse("blockhash", "the payment's blockhash is not the issued payment's");
  const signed = composedSignature(bytes, found, wanted.player);
  if ("reason" in signed) return refuse(signed.check, signed.reason);
  return { ok: true, ...signed, blockhash: found.blockhash };
}

/**
 * A composed Pack payment read with no issued payment to hold it to: what the operator's `adopt` has of a payment that
 * landed and the record does not know. It is held to the network's USDC, the vault's treasuries and a Pack's memo.
 */
export async function checkComposedMessage(
  bytes: Uint8Array,
  template: PackTemplate,
  tables: TableEntries = {},
): Promise<PackCheck> {
  const found = paymentIn(bytes, tables);
  if (!found.ok) return no(found.reason);
  const player = found.feePayer;
  const memo = MEMO_OPEN.exec(Buffer.from(found.memo.data ?? new Uint8Array()).toString("utf8"))?.[1];
  if (!memo || found.memo.accounts?.length)
    return no("the memo is not a pack memo: an id, :open, and at most a version");
  const paid = await paidTransfer(
    new Uint8Array(found.transfer.data ?? new Uint8Array()),
    (found.transfer.accounts ?? []).map((a) => a.address),
    template,
    player,
  );
  if ("reason" in paid) return no(paid.reason);
  const signed = composedSignature(bytes, found, player);
  if ("reason" in signed) return no(signed.reason);
  return { ok: true, memo, ...signed, blockhash: found.blockhash, ...paid, player, playerSigned: true };
}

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
