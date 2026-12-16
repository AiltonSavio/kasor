import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { address, isOffCurveAddress } from "@solana/kit";
import { expect, it, vi } from "vitest";
import {
  type ControlCase,
  type ControlFacts,
  controlAddresses,
  controlCases,
  pumpMintAuthority,
  type Recording,
  readControlFacts,
  recordControlFixture,
  zeroAddress,
} from "../scripts/record-control-fixtures";
import { account, bytes, classic, initialized, pump } from "./helpers/chainOwnership";

const metadata = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

/** Fartcoin as the chain shows it: pump.fun's mint authority, a 150-byte curve with no creator, nothing else. */
function fartcoin(creator?: string) {
  const curve = Buffer.alloc(150);
  curve.set([23, 183, 248, 55, 96, 216, 172, 96]);
  curve[48] = 1;
  if (creator) curve.set(bytes(creator), 49);
  const mint = controlCases.fartcoin.mint;
  const record = Buffer.concat([Buffer.of(4), bytes(pumpMintAuthority), bytes(mint), Buffer.alloc(300)]);
  const value = [
    { ...account(classic, initialized), lamports: 5, rentEpoch: 7 },
    account(metadata, record),
    account(pump, curve),
    null,
    null,
  ];
  return vi.fn(async () => ({ context: { slot: 1234 }, value }));
}

/** Ticket 298's rule, written from the design: who controls a token, given what its accounts read as. */
function controllerOf(facts: ControlFacts, sharingConfig: string): ControlCase["controller"] {
  const authority = facts.updateAuthority;
  if (authority && authority !== zeroAddress && authority !== pumpMintAuthority) {
    if (!isOffCurveAddress(address(authority)))
      return { rule: "update authority", address: authority, proof: "wallet" };
    if (facts.squads) return { rule: "update authority", address: authority, proof: "squads memo" };
  }
  if (facts.curve?.holderReward || facts.pool?.holderReward) return null;
  // After graduation pump.fun pays the creator fee to the pool's coin_creator, whatever the curve still says.
  const creator = facts.pool?.coinCreator ?? facts.curve?.creator;
  if (!creator || creator === zeroAddress) return null;
  if (creator === sharingConfig) {
    const config = facts.sharing;
    return config?.version === 2 && config.status === "Active" && config.admin !== zeroAddress
      ? { rule: "fee-sharing admin", address: config.admin, proof: "wallet" }
      : null;
  }
  return isOffCurveAddress(address(creator))
    ? null
    : { rule: "pump.fun creator", address: creator, proof: "wallet" };
}

it("records every account the ownership rule reads in one call at one slot, without unrelated fields", async () => {
  const rpc = fartcoin();
  const record = await recordControlFixture("fartcoin", rpc);
  const addresses = await controlAddresses(controlCases.fartcoin);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("getMultipleAccounts", [
    addresses,
    { commitment: "confirmed", encoding: "base64" },
  ]);
  expect(record.slot).toBe(1234);
  expect(record.addresses).toEqual(addresses);
  expect(record.accounts[0]).toEqual(account(classic, initialized));
});

it("refuses a snapshot that no longer reads as its case says and names the field", async () => {
  const stranger = "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV";
  await expect(recordControlFixture("fartcoin", fartcoin(stranger))).rejects.toThrow(
    `fartcoin: curve.creator reads ${stranger}, not ${zeroAddress}`,
  );
});

it("derives a pool from the quote mint the curve names, not always SOL", async () => {
  const [brok, pino] = await Promise.all([controlCases.brok, controlCases.pino].map(controlAddresses));
  expect(brok[4]).toBe("2hAZAsB63kGThF2BvhoMxoSUGWk8mvkdWudVXGNLLKQ4");
  expect(pino[4]).not.toBe(brok[4]);
});

const dir = join(import.meta.dirname, "fixtures/control");
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
it("has a recording for every case (re-record: scripts/record-control-fixtures.ts with MAINNET_RPC_URL)", () => {
  expect(files.sort()).toEqual(
    Object.keys(controlCases)
      .map((name) => `${name}.json`)
      .sort(),
  );
});
for (const file of files)
  it(`the recorded mainnet accounts in ${file} read as its case says, and name its stated controller`, async () => {
    const name = file.replace(/\.json$/, "") as keyof typeof controlCases;
    const probe: ControlCase = controlCases[name];
    const record: Recording = JSON.parse(readFileSync(join(dir, file), "utf8"));
    expect(record.slot).toBeGreaterThan(0);
    expect(record.addresses).toEqual(await controlAddresses(probe));
    const facts = await readControlFacts(probe, record);
    expect(facts).toEqual(probe.facts);
    expect(controllerOf(facts, record.addresses[3])).toEqual(probe.controller);
  });
