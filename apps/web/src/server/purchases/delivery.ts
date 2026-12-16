import { createHash } from "node:crypto";
import { BUBBLEGUM_PROGRAM_ADDRESS as BUBBLEGUM } from "@kasor/sdk";
import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getBase58Encoder,
  isOffCurveAddress,
} from "@solana/kit";

export type DeliveryExpectation = { memo: string; card: string; wallet: string; feePayer: string };
export type DeliveryCheck =
  | { ok: true; slot: number }
  | { ok: false; reason: string; unknownShape?: boolean };

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const CORE = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const TOKEN_METADATA = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
/** Core's Transfer with no compression proof, as base58: the only data seen on a delivery. */
const CORE_TRANSFER_DATA = "24o";

const TRANSFER_V2 = [0x77, 0x28, 0x06, 0xeb, 0xea, 0xdd, 0xf8, 0x31];

/**
 * The compressed Card a Bubblegum `TransferV2` moves: it is no account of the transfer, but Bubblegum's address of the tree
 * (its seventh account) and the leaf's nonce (the eight bytes before the last four of its data).
 */
export function compressedCardOf(accounts: unknown[], data: unknown): string | undefined {
  if (typeof data !== "string" || typeof accounts[6] !== "string") return undefined;
  try {
    const bytes = getBase58Encoder().encode(data);
    if (bytes.length < 8 + 12 || TRANSFER_V2.some((b, i) => bytes[i] !== b)) return undefined;
    const nonce = bytes.slice(bytes.length - 12, bytes.length - 4);
    // Delivery and checkout both read synchronously. Kit's getProgramDerivedAddress uses async Web Crypto.
    const encoder = getAddressEncoder();
    const tree = Buffer.from(encoder.encode(address(accounts[6])));
    const program = Buffer.from(encoder.encode(BUBBLEGUM));
    const seed = createHash("sha256").update("asset").update(tree).update(nonce);
    for (let bump = 255; bump > 0; bump--) {
      const hash = seed
        .copy()
        .update(Uint8Array.of(bump))
        .update(program)
        .update("ProgramDerivedAddress")
        .digest();
      const card = getAddressDecoder().decode(hash);
      if (isOffCurveAddress(card)) return card;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Token Metadata's Transfer of one token, as base58: the only data seen on a pNFT delivery. */
const PNFT_TRANSFER_DATA = "D9kCuD4PTuQuyCK";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : undefined;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const no = (reason: string, unknownShape = false): DeliveryCheck => ({ ok: false, reason, unknownShape });

export function checkDelivery(tx: unknown, expected: DeliveryExpectation): DeliveryCheck {
  const root = obj(tx);
  const meta = obj(root?.meta);
  const message = obj(obj(root?.transaction)?.message);
  if (!root || !meta || !message || typeof root.slot !== "number")
    return no("the transaction could not be read");
  if (meta.err !== null) return no("the sending transaction failed");

  const keys = list(message.accountKeys).map(obj);
  if (keys[0]?.pubkey !== expected.feePayer || keys[0]?.signer !== true) {
    return no("the sending transaction is not signed by the vault's wallet");
  }

  const instructions = list(message.instructions).map(obj);
  if (instructions.length !== 4) return no("the sending transaction is not the known shape", true);
  const [budgetA, transfer, memo, budgetB] = instructions;
  if (
    budgetA?.programId !== COMPUTE_BUDGET ||
    budgetB?.programId !== COMPUTE_BUDGET ||
    memo?.programId !== MEMO
  ) {
    return no("the sending transaction is not the known shape", true);
  }
  if (
    list(meta.innerInstructions).some((inner) =>
      list(obj(inner)?.instructions).some((ix) => obj(ix)?.programId === MEMO),
    )
  ) {
    return no("the sending transaction holds a second memo", true);
  }

  const wanted = new RegExp(`^${expected.memo.replace(/[^a-z0-9-]/gi, "\\$&")}:send:r[0-9a-f]{64}$`);
  if (typeof memo.parsed !== "string" || !wanted.test(memo.parsed)) {
    return no("the sending transaction's memo is not this Purchase's");
  }

  const accounts = list(transfer?.accounts);
  if (transfer?.programId === CORE) {
    if (transfer.data !== CORE_TRANSFER_DATA) return no("the asset instruction is not a transfer", true);
    if (accounts[0] !== expected.card) return no("the transfer moves another Card");
    if (accounts[4] !== expected.wallet) return no("the transfer's new owner is not the Purchase's wallet");
    return { ok: true, slot: root.slot };
  }
  if (transfer?.programId === TOKEN_METADATA) {
    if (transfer.data !== PNFT_TRANSFER_DATA)
      return no("the token instruction is not the transfer seen on a delivery", true);
    if (!accounts.includes(expected.card)) return no("the transfer moves another Card");
    if (!Array.isArray(meta.preTokenBalances) || !Array.isArray(meta.postTokenBalances)) {
      return no("the sending transaction came without its token balances");
    }
    const holds = (balances: unknown) =>
      list(balances)
        .map(obj)
        .filter((b) => b?.mint === expected.card && b?.owner === expected.wallet)
        .map((b) => obj(b?.uiTokenAmount)?.amount);
    const before = holds(meta.preTokenBalances);
    const after = holds(meta.postTokenBalances);
    if (after.length !== 1 || after[0] !== "1")
      return no("the Purchase's wallet does not hold the Card after the transfer");
    if (before.some((amount) => amount !== "0")) return no("the Purchase's wallet already held the Card");
    return { ok: true, slot: root.slot };
  }
  if (transfer?.programId === BUBBLEGUM) {
    const card = compressedCardOf(accounts, transfer.data);
    if (!card) return no("the Bubblegum instruction is not a transfer", true);
    if (card !== expected.card) return no("the transfer moves another Card");
    if (accounts[5] !== expected.wallet) return no("the transfer's new owner is not the Purchase's wallet");
    return { ok: true, slot: root.slot };
  }
  return no("the sending transaction is not the known shape", true);
}
