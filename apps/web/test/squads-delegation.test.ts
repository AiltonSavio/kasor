import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { delegationMemo } from "@/lib/tokenPack/control";
import { type Delegation, squadsDelegation, tokenAccess } from "@/server/tokenPack/ownership";
import type { Rpc } from "@/server/tokenVerdicts";
import { controlCases, type Recording } from "../scripts/record-control-fixtures";
import { bytes } from "./helpers/chainOwnership";
import { replay } from "./helpers/replayRecording";

// Proof P2 of ticket 298, on transactions recorded on devnet: a 2-of-3 Squads v4 multisig whose vault 0 executed a
// Memo v2 naming a delegate, and the look-alikes the rule refuses.
const dir = join(import.meta.dirname, "fixtures/control/squads-memo");
const load = (name: string) => JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
const squads = load("multisig") as {
  slot: number;
  multisig: string;
  vaultIndex: number;
  vault: string;
  delegate: string;
  mint: string;
  account: NonNullable<Recording["accounts"][number]>;
};
const { multisig, vault, delegate, mint } = squads;
const stranger = "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV";

/** Answers the multisig read from its recording and the transaction read from the case's. */
function chain(name: string, multisigAccount: unknown = squads.account): Rpc {
  const { signature, transaction } = load(name);
  return async (method, params) => {
    if (method === "getMultipleAccounts")
      return { value: (params[0] as string[]).map(() => multisigAccount) };
    if (method !== "getTransaction" || params[0] !== signature) throw Error(`unexpected ${method}`);
    expect(params[1]).toEqual({
      encoding: "json",
      commitment: "finalized",
      maxSupportedTransactionVersion: 1,
    });
    return transaction;
  };
}
const submit = (name: string, wallet = delegate, rpc = chain(name)) =>
  squadsDelegation(rpc, { mint, wallet, vault, multisig, signature: load(name).signature });

it("the memo names the mint and the delegate", () => {
  expect(delegationMemo(mint, delegate)).toBe(`kasor:claim:v1:${mint}:${delegate}`);
});

it("reads a delegation from the vault's executed Memo v2", async () => {
  const { transaction } = load("delegation");
  expect(await submit("delegation")).toEqual({
    delegation: { mint, vault, multisig, index: squads.vaultIndex, delegate, slot: transaction.slot },
  });
});

it.each([
  ["memo-v1", "no-memo", "Memo v1 does not check that the vault signed"],
  ["memo-without-vault", "no-memo", "the vault is not among the memo's accounts"],
  ["member-signed", "no-memo", "one member signed the memo alone"],
  ["failed", "transaction-failed", "the transaction failed"],
])("refuses %s as %s: %s", async (name, reason) => {
  const answer = await submit(name);
  expect(answer).not.toHaveProperty("delegation");
  expect(answer).toMatchObject({ reason, words: expect.any(String) });
});

it("grants only the delegate the memo names, from a multisig whose vault is the controller", async () => {
  expect(await submit("delegation", stranger)).toMatchObject({ reason: "no-memo" });
  const otherMultisig = await squadsDelegation(chain("delegation"), {
    mint,
    wallet: delegate,
    vault: stranger,
    multisig,
    signature: load("delegation").signature,
  });
  expect(otherMultisig).toMatchObject({ reason: "not-the-vault", words: expect.stringContaining("vault") });
  const notSquads = { ...squads.account, owner: "11111111111111111111111111111111" };
  expect(await submit("delegation", delegate, chain("delegation", notSquads))).toMatchObject({
    reason: "not-squads",
    words: expect.stringContaining("Squads"),
  });
  const unseen: Rpc = async (method, params) =>
    method === "getTransaction" ? null : chain("delegation")(method, params);
  expect(await submit("delegation", delegate, unseen)).toMatchObject({
    reason: "not-finalized",
    words: expect.stringContaining("finalized"),
  });
});

/** PENGU as recorded on mainnet, with its update authority moved to the devnet multisig's vault. */
function pengu(): Recording {
  const record: Recording = JSON.parse(
    readFileSync(join(import.meta.dirname, "fixtures/control/pengu.json"), "utf8"),
  );
  const metadata = record.accounts[1];
  if (!metadata) throw Error("PENGU's metadata is missing");
  const data = Buffer.from(metadata.data[0], "base64");
  data.set(bytes(vault), 1);
  record.accounts[1] = { ...metadata, data: [data.toString("base64"), "base64"] };
  record.addresses[5] = multisig;
  record.accounts[5] = squads.account;
  return record;
}
const delegation: Delegation = { mint, vault, multisig, index: 0, delegate, slot: 1 };
const access = (wallet: string, record = pengu(), delegations = [delegation]) =>
  tokenAccess("mainnet", replay(record, wallet), wallet, controlCases.pengu.mint, {
    delegations: (m) => delegations.filter((d) => d.mint === m),
  });

it("a stored delegation lets its delegate claim while the vault controls the token", async () => {
  expect(await access(delegate)).toEqual({
    allowed: true,
    controller: { rule: "update authority", address: vault, proof: "squads memo" },
  });
  expect(await access(stranger)).toMatchObject({ allowed: false, reason: "multisig" });
});

it("a delegation holds nothing once the vault hands the update authority on, or the multisig is gone", async () => {
  const moved = pengu();
  const metadata = moved.accounts[1];
  if (!metadata) throw Error("PENGU's metadata is missing");
  const data = Buffer.from(metadata.data[0], "base64");
  data.set(bytes(stranger), 1);
  moved.accounts[1] = { ...metadata, data: [data.toString("base64"), "base64"] };
  expect(await access(delegate, moved)).toMatchObject({ allowed: false, reason: "not-controller" });
  const closed = pengu();
  closed.accounts[5] = null;
  expect(await access(delegate, closed)).toMatchObject({ allowed: false, reason: "multisig" });
  expect(await access(delegate, pengu(), [{ ...delegation, index: 1 }])).toMatchObject({
    allowed: false,
    reason: "multisig",
  });
});

it("an entry check made without delegations is never reused for one made with them", async () => {
  const record = pengu();
  const check = (delegations: Delegation[]) =>
    tokenAccess("mainnet", replay(record, delegate), delegate, controlCases.pengu.mint, {
      entry: true,
      delegations: () => delegations,
    });
  expect(await check([])).toMatchObject({ allowed: false, reason: "multisig" });
  expect(await check([delegation])).toMatchObject({ allowed: true });
});

it("reads the vault from accounts a lookup table loaded", async () => {
  const { signature, transaction } = load("delegation");
  const tx = structuredClone(transaction);
  const keys: string[] = tx.transaction.message.accountKeys;
  tx.meta.loadedAddresses = { writable: [], readonly: [vault] };
  tx.transaction.message.accountKeys = keys.map((k) => (k === vault ? stranger : k));
  tx.meta.innerInstructions[0].instructions[0].accounts = [keys.length];
  const rpc: Rpc = async (method, params) =>
    method === "getTransaction" ? tx : chain("delegation")(method, params);
  expect(await squadsDelegation(rpc, { mint, wallet: delegate, vault, multisig, signature })).toHaveProperty(
    "delegation",
  );
});
