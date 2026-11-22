import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type Address,
  address,
  type EncodedAccount,
  getAddressEncoder,
  getBase64Encoder,
  type Instruction,
  lamports,
  type TransactionSigner,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { buildSignedTransaction, CARD_MARGIN_PROGRAM_ADDRESS, type LookupTables } from "../src";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const fixtures = here("../../../programs/card_margin/tests/fixtures/");

export const CC_PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");
export const POLICY = address("6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
export const USDC_MINT = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
export const USDC = 1_000_000n;

export function fixtureAccount(name: string): EncodedAccount {
  const json = JSON.parse(readFileSync(`${fixtures}accounts/${name}.json`, "utf8"));
  const data = new Uint8Array(getBase64Encoder().encode(json.account.data[0]));
  return {
    address: address(json.pubkey),
    data,
    executable: false,
    lamports: lamports(BigInt(json.account.lamports)),
    programAddress: address(json.account.owner),
    space: BigInt(data.length),
  };
}

export function newSvm(): LiteSVM {
  const svm = new LiteSVM();
  svm.addProgramFromFile(CARD_MARGIN_PROGRAM_ADDRESS, here("../../../target/deploy/card_margin.so"));
  svm.addProgramFromFile(CC_PROGRAM, `${fixtures}programs/cc_buyback.so`);
  svm.setAccount(fixtureAccount("policy"));
  svm.setAccount(fixtureAccount("usdc_mint"));
  return svm;
}

export function setTokenAccount(svm: LiteSVM, token: Address, owner: Address, amount: bigint) {
  const data = new Uint8Array(165);
  data.set(getBase58Bytes(USDC_MINT), 0);
  data.set(getBase58Bytes(owner), 32);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  data[108] = 1;
  svm.setAccount({
    address: token,
    data,
    executable: false,
    lamports: lamports(2_039_280n),
    programAddress: TOKEN_PROGRAM_ADDRESS,
    space: 165n,
  });
}

export async function usdcAccountOf(owner: Address): Promise<Address> {
  const [token] = await findAssociatedTokenPda({
    owner,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
  return token;
}

export function tokenBalance(svm: LiteSVM, token: Address): bigint {
  const account = svm.getAccount(token);
  if (!account.exists) throw new Error(`no account ${token}`);
  return new DataView(account.data.buffer, account.data.byteOffset).getBigUint64(64, true);
}

export async function send(
  svm: LiteSVM,
  feePayer: TransactionSigner,
  instructions: Instruction[],
  lookupTables?: LookupTables,
) {
  const transaction = await buildSignedTransaction({
    feePayer,
    instructions,
    blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
    lookupTables,
  });
  const result = svm.sendTransaction(transaction);
  svm.expireBlockhash();
  if (result instanceof FailedTransactionMetadata) {
    throw new Error(`${result.err()}\n${result.meta().logs().join("\n")}`);
  }
  return { transaction, result };
}

function getBase58Bytes(a: Address): Uint8Array {
  return new Uint8Array(getAddressEncoder().encode(a));
}
