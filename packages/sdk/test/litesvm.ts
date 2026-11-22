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
import {
  buildSignedTransaction,
  CARD_MARGIN_PROGRAM_ADDRESS,
  findProgramDataAddress,
  type LookupTables,
} from "../src";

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

export const CORE_PROGRAM = address("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

/** Adds Metaplex Core, the Card's collection and a clean Card held by `holder`; returns the Card's address. */
export function addCard(svm: LiteSVM, holder: Address): { card: Address; collection: Address } {
  svm.addProgramFromFile(CORE_PROGRAM, `${fixtures}programs/mpl_core.so`);
  const collection = fixtureAccount("collection");
  const card = fixtureAccount("card");
  const data = new Uint8Array(card.data);
  data.set(getAddressEncoder().encode(holder), 1);
  svm.setAccount(collection);
  svm.setAccount({ ...card, data });
  return { card: card.address, collection: collection.address };
}

export async function newSvm(upgradeAuthority: Address, quoteSigner?: Address): Promise<LiteSVM> {
  const svm = new LiteSVM();
  const elf = new Uint8Array(readFileSync(here("../../../target/deploy/card_margin.so")));
  svm.addProgram(CARD_MARGIN_PROGRAM_ADDRESS, elf);
  await makeUpgradeable(svm, elf, upgradeAuthority);
  svm.addProgramFromFile(CC_PROGRAM, `${fixtures}programs/cc_buyback.so`);
  const policy = fixtureAccount("policy");
  if (quoteSigner) {
    const data = new Uint8Array(policy.data);
    data.set(getAddressEncoder().encode(quoteSigner), 72);
    svm.setAccount({ ...policy, data });
  } else svm.setAccount(policy);
  svm.setAccount(fixtureAccount("usdc_mint"));
  svm.setAccount(fixtureAccount("lane_treasury"));
  svm.setAccount(fixtureAccount("rent_vault"));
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

const UPGRADEABLE_LOADER = address("BPFLoaderUpgradeab1e11111111111111111111111");

async function makeUpgradeable(svm: LiteSVM, elf: Uint8Array, upgradeAuthority: Address) {
  const programData = await findProgramDataAddress();
  const program = new Uint8Array(36);
  program[0] = 2;
  program.set(getBase58Bytes(programData), 4);
  const data = new Uint8Array(45 + elf.length);
  data[0] = 3;
  data[12] = 1;
  data.set(getBase58Bytes(upgradeAuthority), 13);
  data.set(elf, 45);
  const account = (address: Address, bytes: Uint8Array, executable: boolean): EncodedAccount => ({
    address,
    data: bytes,
    executable,
    lamports: lamports(1_000_000_000n),
    programAddress: UPGRADEABLE_LOADER,
    space: BigInt(bytes.length),
  });
  svm.setAccount(account(programData, data, false));
  svm.setAccount(account(CARD_MARGIN_PROGRAM_ADDRESS, program, true));
}
