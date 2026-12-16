import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  claimAddresses,
  claimCases,
  type Recording,
  readClaimFacts,
  recordClaimFixture,
} from "../scripts/record-claim-fixtures";
import { account, bytes, classic, initialized, pump } from "./helpers/chainOwnership";

const pumpMintAuthority = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM";
const metadata = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";

/** Fartcoin as the chain shows it: pump.fun's mint authority, a 150-byte curve with no creator, nothing else. */
async function fartcoin(creator?: string) {
  const curve = Buffer.alloc(150);
  curve.set([23, 183, 248, 55, 96, 216, 172, 96]);
  curve[48] = 1;
  if (creator) curve.set(bytes(creator), 49);
  const mint = claimCases.fartcoin.mint;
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

it("records every account the claim rule reads in one call at one slot, without unrelated fields", async () => {
  const rpc = await fartcoin();
  const record = await recordClaimFixture("fartcoin", rpc);
  const addresses = await claimAddresses(claimCases.fartcoin);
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
  await expect(recordClaimFixture("fartcoin", await fartcoin(stranger))).rejects.toThrow(
    `fartcoin: curve.creator reads ${stranger}, not 11111111111111111111111111111111`,
  );
});

const dir = join(import.meta.dirname, "fixtures/claims");
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
it("has a recording for every case", () => {
  expect(files.sort()).toEqual(
    Object.keys(claimCases)
      .map((name) => `${name}.json`)
      .sort(),
  );
});
for (const file of files)
  it(`the recorded mainnet accounts in ${file} read as its case says`, async () => {
    const name = file.replace(/\.json$/, "") as keyof typeof claimCases;
    const probe = claimCases[name];
    const record: Recording = JSON.parse(readFileSync(join(dir, file), "utf8"));
    expect(record.slot).toBeGreaterThan(0);
    expect(record.addresses).toEqual(await claimAddresses(probe));
    expect(await readClaimFacts(probe, record)).toEqual(probe.facts);
  });
