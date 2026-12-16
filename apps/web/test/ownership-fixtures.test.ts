import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ownsToken } from "@/server/tokenPack/ownership";
import {
  assertCurveAsRecorded,
  type OwnershipCase,
  ownershipCases,
  type Recording,
  recordOwnershipFixture,
} from "../scripts/record-ownership-fixtures";
import {
  account,
  bytes,
  classic,
  initialized,
  pump,
  syntheticClassic,
  token22,
} from "./helpers/chainOwnership";

const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const authority = "9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw";
const twoStrangersCreator = ownershipCases.twostrangers.wallet;
const pumpMintAuthority = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM";
const cases = Object.fromEntries(
  Object.entries(ownershipCases).map(([name, probe]) => [`${name}.json`, probe]),
) as Record<string, OwnershipCase>;

async function replay(recording: Recording, probe: OwnershipCase) {
  const { mint, wallet, expected } = probe;
  const { addresses, accounts, slot } = recording;
  expect(slot).toBeGreaterThan(0);
  expect(addresses).toHaveLength(4);
  expect(accounts).toHaveLength(4);
  expect(addresses.slice(0, 2)).toEqual([wallet, mint]);
  for (const account of accounts)
    if (account) {
      expect(typeof account.executable).toBe("boolean");
      expect(account.data[1]).toBe("base64");
      expect(Buffer.from(account.data[0], "base64").toString("base64")).toBe(account.data[0]);
    }
  const check = async (signer: string) => {
    const rpc = vi.fn(async (method: string, params: unknown[]) => {
      expect(method).toBe("getMultipleAccounts");
      expect(params[0]).toEqual([signer, ...addresses.slice(1)]);
      return { context: { slot }, value: [signer === wallet ? accounts[0] : null, ...accounts.slice(1)] };
    });
    const allowed = await ownsToken("mainnet", rpc, signer, mint);
    expect(rpc).toHaveBeenCalledTimes(1);
    return allowed;
  };
  expect(await check(wallet)).toBe(expected);
  expect(await check(wallet === twoStrangersCreator ? authority : twoStrangersCreator)).toBe(false);
}
it("records the production read at one slot, strips unrelated fields and replays synthetic bytes", async () => {
  const value = syntheticClassic(bonk, authority).map((a) => a && { ...a, lamports: 123, rentEpoch: 4 });
  const rpc = vi.fn(async () => ({ context: { slot: 1234 }, value }));
  const record = await recordOwnershipFixture("bonk", rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("getMultipleAccounts", [
    record.addresses,
    { commitment: "confirmed", encoding: "base64" },
  ]);
  expect(record.slot).toBe(1234);
  expect(record.accounts).toEqual(syntheticClassic(bonk, authority));
  await replay(record, cases["bonk.json"]);
});
it("refuses to record a missing account batch or slot", async () => {
  for (const answer of [{ context: { slot: 42 }, value: [] }, { value: syntheticClassic(bonk, authority) }])
    await expect(recordOwnershipFixture("bonk", async () => answer)).rejects.toThrow();
});
const dir = join(import.meta.dirname, "fixtures/ownership");
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
if (!files.length)
  it.skip("No recorded ownership fixtures. Run pnpm exec tsx scripts/record-ownership-fixtures.ts with MAINNET_RPC_URL set.", () => {});
for (const file of files)
  it(`replays the recorded mainnet accounts in ${file} and refuses a stranger`, async () => {
    const probe = cases[file];
    expect(probe).toBeDefined();
    const record: Recording = JSON.parse(readFileSync(join(dir, file), "utf8"));
    await replay(record, probe);
    const [, mint, metadata, curve] = record.accounts;
    expect(mint?.owner).toBe(probe.program);
    if (!probe.curve) {
      expect(Buffer.from(metadata?.data[0] ?? "", "base64").subarray(1, 33)).toEqual(bytes(authority));
    } else {
      assertCurveAsRecorded(file, curve ?? null, probe.curve);
    }
  });
it("a program-held update authority owns nothing: pump.fun's mint authority on Just memecoin's recorded metadata", async () => {
  expect(files).toContain("justmemecoin.json");
  const record: Recording = JSON.parse(readFileSync(join(dir, "justmemecoin.json"), "utf8"));
  const metadata = Buffer.from(record.accounts[2]?.data[0] ?? "", "base64");
  expect(metadata.subarray(1, 33)).toEqual(bytes(pumpMintAuthority));
  const rpc = vi.fn();
  expect(await ownsToken("mainnet", rpc, pumpMintAuthority, ownershipCases.justmemecoin.mint)).toBe(false);
  expect(rpc).not.toHaveBeenCalled();
});

it.each(["twostrangers", "goat"] as const)("records and replays synthetic %s curve bytes", async (name) => {
  const goat = name === "goat";
  const curve = Buffer.alloc(goat ? 150 : 206);
  curve.set([23, 183, 248, 55, 96, 216, 172, 96]);
  curve[48] = 1;
  if (!goat) curve.set(bytes(twoStrangersCreator), 49);
  const rpc = async () => ({
    context: { slot: 987 },
    value: [null, account(goat ? classic : token22, initialized), null, account(pump, curve)],
  });
  await replay(await recordOwnershipFixture(name, rpc), cases[`${name}.json`]);
  if (goat) {
    curve.set(bytes(twoStrangersCreator), 49);
    await expect(recordOwnershipFixture(name, rpc)).rejects.toThrow("goat's curve names a creator");
  }
});

it("refuses to record a token whose chain no longer reads as its case says", async () => {
  const creator = ownershipCases.justmemecoin.wallet;
  const answer = (change: (curve: Buffer) => Buffer, program = classic, curveOwner = pump) => {
    const curve = Buffer.alloc(150);
    curve.set([23, 183, 248, 55, 96, 216, 172, 96]);
    curve.set(bytes(creator), 49);
    return async () => ({
      context: { slot: 987 },
      value: [null, account(program, initialized), null, account(curveOwner, change(curve))],
    });
  };
  const same = (curve: Buffer) => curve;
  await expect(recordOwnershipFixture("justmemecoin", answer(same))).resolves.toMatchObject({ slot: 987 });
  for (const [rpc, reason] of [
    [answer(same, token22), `justmemecoin's mint is not owned by ${classic}`],
    [answer(same, classic, classic), "justmemecoin's curve is not a pump.fun account"],
    [answer((c) => Buffer.concat([c, Buffer.alloc(56)])), "justmemecoin's curve is 206 bytes, not 150"],
    [
      answer((c) => {
        c[48] = 1;
        return c;
      }),
      "justmemecoin's curve is complete, unlike its record",
    ],
    [
      answer((c) => {
        c.set(bytes(twoStrangersCreator), 49);
        return c;
      }),
      "justmemecoin's curve names another creator",
    ],
  ] as const)
    await expect(recordOwnershipFixture("justmemecoin", rpc)).rejects.toThrow(reason);
});
