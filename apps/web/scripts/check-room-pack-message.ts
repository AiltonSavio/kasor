/**
 * What the devnet Vault signs for a Pack whose buyer is a program-owned address, and whether a separate recipient
 * (`altPlayerAddress`) or auto-sell (`turbo`) changes the signed message. It asks for Packs and pays for none: each
 * request leaves one unpaid Pack at the Vault, so run it sparingly.
 *
 *   pnpm exec tsx scripts/check-room-pack-message.ts [machine ...]      (from apps/web)
 *
 * With `OUT=<file>` it asks once per machine and writes the answers as the rooms program's test fixture.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  address,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getProgramDerivedAddress,
  getTransactionDecoder,
} from "@solana/kit";

const API = process.env.CC_API ?? "https://dev-gacha.collectorcrypt.com";
const ROOMS_PROGRAM = address("82mt8coDzaqcRqL4QuM9tTYZUaDSo2bY7dqFmjm2m1HM");
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const MACHINES = process.argv.slice(2).length ? process.argv.slice(2) : ["eionepiece_25", "eionepiece_50"];

/** A fresh address no key signs for, as a slot's would be. */
async function programOwned() {
  const [found] = await getProgramDerivedAddress({
    programAddress: ROOMS_PROGRAM,
    seeds: ["probe", randomBytes(16)],
  });
  return found;
}

type Shape = {
  status: number;
  transaction?: string;
  error?: string;
  memo?: string;
  payMemo?: string;
  memoOnChain?: string;
  transactionBytes?: number;
  messageBytes?: number;
  version?: string;
  signers?: string[];
  signed?: boolean[];
  accounts?: string[];
  instructions?: { program: string; accounts: string[]; data: string }[];
};

async function ask(body: Record<string, unknown>): Promise<Shape> {
  const res = await fetch(`${API}/api/generatePack`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    return { status: res.status, error: text.slice(0, 200) };
  }
  if (typeof json.transaction !== "string") {
    return { status: res.status, error: JSON.stringify(json).slice(0, 300) };
  }
  const bytes = getBase64Encoder().encode(json.transaction);
  const tx = getTransactionDecoder().decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  const accounts = message.staticAccounts as readonly string[];
  type Raw = { programAddressIndex: number; accountIndices?: readonly number[]; data?: Uint8Array };
  if (!("instructions" in message)) return { status: res.status, error: "not a legacy or v0 message" };
  const instructions = (message.instructions as readonly Raw[]).map((ix) => ({
    program: accounts[ix.programAddressIndex] ?? "?",
    accounts: (ix.accountIndices ?? []).map((i) => accounts[i] ?? "?"),
    data: Buffer.from(ix.data ?? new Uint8Array()).toString("hex"),
  }));
  const memoIx = instructions.find((ix) => ix.program === MEMO_PROGRAM);
  return {
    status: res.status,
    transaction: json.transaction,
    memo: String(json.memo),
    payMemo: typeof json.payMemo === "string" ? json.payMemo : undefined,
    memoOnChain: memoIx ? Buffer.from(memoIx.data, "hex").toString("utf8") : undefined,
    transactionBytes: bytes.length,
    messageBytes: tx.messageBytes.length,
    version: String(message.version),
    signers: Object.keys(tx.signatures),
    signed: Object.values(tx.signatures).map((s) => s !== null),
    accounts: [...accounts],
    instructions,
  };
}

/** The parts of a message that do not change from one Pack to the next: no memo, no blockhash. */
function fixedParts(shape: Shape, buyer: string) {
  const name = (key: string) => (key === buyer ? "<buyer>" : key);
  return JSON.stringify({
    version: shape.version,
    signers: shape.signers?.map(name),
    accounts: shape.accounts?.map(name).filter((key) => !key.startsWith("<") || key === "<buyer>").length,
    instructions: shape.instructions?.map((ix) => ({
      program: ix.program,
      accounts: ix.accounts.length,
      data: ix.program === MEMO_PROGRAM ? "<memo>" : ix.data,
    })),
  });
}

const termsOf = (shape: Shape) => shape.memoOnChain?.split(":").slice(2).join(":");

async function capture(out: string) {
  const packs = [];
  for (const machine of MACHINES) {
    const buyer = await programOwned();
    const shape = await ask({ playerAddress: buyer, packType: machine, turbo: false });
    if (shape.error) throw new Error(`${machine}: HTTP ${shape.status} ${shape.error}`);
    const transfer = shape.instructions?.[2];
    packs.push({
      machine,
      buyer,
      feePayer: shape.signers?.[0],
      source: transfer?.accounts[0],
      mint: transfer?.accounts[1],
      treasury: transfer?.accounts[2],
      price: Number(Buffer.from(transfer?.data ?? "", "hex").readBigUInt64LE(1)),
      memo: shape.memo,
      payMemo: shape.payMemo,
      transaction: shape.transaction,
    });
  }
  const note = `Unpaid generatePack answers for program-owned buyers, captured on devnet on ${new Date().toISOString().slice(0, 10)} by apps/web/scripts/check-room-pack-message.ts. Never paid.`;
  writeFileSync(out, `${JSON.stringify({ note, packs }, null, 1)}\n`);
  console.log(`wrote ${packs.length} pack messages to ${out}`);
}

async function main() {
  if (process.env.OUT) return capture(process.env.OUT);
  let failed = false;
  for (const machine of MACHINES) {
    const buyers = [await programOwned(), await programOwned(), await programOwned()];
    const elsewhere = await programOwned();
    const plain = await ask({ playerAddress: buyers[0], packType: machine, turbo: false });
    const redirected = await ask({
      playerAddress: buyers[1],
      packType: machine,
      turbo: false,
      altPlayerAddress: elsewhere,
    });
    const turbo = await ask({ playerAddress: buyers[2], packType: machine, turbo: true });
    console.log(`\n== ${machine}`);
    for (const [label, shape, buyer] of [
      ["plain", plain, buyers[0]],
      ["altPlayerAddress", redirected, buyers[1]],
      ["turbo", turbo, buyers[2]],
    ] as const) {
      if (shape.error) {
        failed = true;
        console.log(`${label}: HTTP ${shape.status} ${shape.error}`);
        continue;
      }
      console.log(
        `${label}: HTTP ${shape.status} · ${shape.version} message ${shape.messageBytes} bytes, transaction ${shape.transactionBytes} bytes`,
      );
      console.log(`  buyer ${buyer} is signer ${shape.signers?.indexOf(buyer)} of ${shape.signers?.length}`);
      console.log(`  memo         ${shape.memo}`);
      console.log(`  payMemo      ${shape.payMemo}`);
      console.log(`  memo on chain (${shape.memoOnChain?.length} bytes) ${shape.memoOnChain}`);
      console.log(`  names the other recipient: ${shape.accounts?.includes(elsewhere)}`);
    }
    if (plain.error || redirected.error || turbo.error) continue;
    console.log(`plain message in full: ${JSON.stringify(plain.instructions)}`);
    const same = (a: Shape, i: number, b: Shape, j: number) =>
      fixedParts(a, buyers[i]) === fixedParts(b, buyers[j]);
    console.log(
      `altPlayerAddress leaves the signed message's shape unchanged: ${same(plain, 0, redirected, 1)}; version and terms ${termsOf(plain)} against ${termsOf(redirected)}`,
    );
    console.log(
      `turbo leaves the signed message's shape unchanged: ${same(plain, 0, turbo, 2)}; version and terms ${termsOf(plain)} against ${termsOf(turbo)}`,
    );
  }
  process.exit(failed ? 1 : 0);
}

await main();
