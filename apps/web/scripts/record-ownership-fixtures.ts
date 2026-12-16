import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { address, getAddressEncoder } from "@solana/kit";
import { jsonRpc } from "../src/server/purchases/clients.ts";
import { ownsToken } from "../src/server/tokenPack/ownership.ts";
import type { Rpc } from "../src/server/tokenVerdicts.ts";

const authority = "9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw";
const classic = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const token22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const pump = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
// Each creator signed its token's pump.fun Create: TwoStrangers at slot 479388303, GOAT in
// 3pMFUaD2…GKF1vV (slot 294880886, before the curve recorded a creator), Just memecoin in
// 4J2rhAy7…ZRsg (slot 360000003).
const twoStrangersCreator = "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV";
const goatCreator = "EZX7c1hARBCiVTY62EJLEPwVsUaZWhmvKkuW3nxexidY";
const justMemecoinCreator = "GpTXmkdvrTajqkzX1fBmC4BUjSboF9dHgfnqPqj8WAc4";

export type OwnershipCase = {
  mint: string;
  wallet: string;
  expected: boolean;
  program: string;
  /** The pump.fun bonding curve as recorded; null for a token that never had one. */
  curve: { size: number; complete: boolean; creator: string | null } | null;
};
export const ownershipCases = {
  bonk: {
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    wallet: authority,
    expected: true,
    program: classic,
    curve: null,
  },
  twostrangers: {
    mint: "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump",
    wallet: twoStrangersCreator,
    expected: true,
    program: token22,
    curve: { size: 206, complete: true, creator: twoStrangersCreator },
  },
  goat: {
    mint: "CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump",
    wallet: goatCreator,
    expected: false,
    program: classic,
    curve: { size: 150, complete: true, creator: null },
  },
  justmemecoin: {
    mint: "GktkoZT6YmjDiRoJewoMVLeTCW3o2ZRvpmc659hpump",
    wallet: justMemecoinCreator,
    expected: true,
    program: classic,
    curve: { size: 150, complete: false, creator: justMemecoinCreator },
  },
} satisfies Record<string, OwnershipCase>;

/** Throws unless the curve account still reads as the case records it. */
export function assertCurveAsRecorded(
  name: string,
  account: Account,
  curve: NonNullable<OwnershipCase["curve"]>,
) {
  const data = Buffer.from(account?.data[0] ?? "", "base64");
  const creator = curve.creator
    ? Buffer.from(getAddressEncoder().encode(address(curve.creator)))
    : Buffer.alloc(32);
  if (account?.owner !== pump) throw Error(`${name}'s curve is not a pump.fun account`);
  if (data.length !== curve.size) throw Error(`${name}'s curve is ${data.length} bytes, not ${curve.size}`);
  if (data[48] !== (curve.complete ? 1 : 0))
    throw Error(`${name}'s curve is ${curve.complete ? "not complete" : "complete"}, unlike its record`);
  if (!data.subarray(49, 81).equals(creator))
    throw Error(`${name}'s curve names ${curve.creator ? "another creator" : "a creator"}`);
}

type Account = { owner: string; executable: boolean; data: [string, "base64"] } | null;
export type Recording = { slot: number; addresses: string[]; accounts: Account[] };

export async function recordOwnershipFixture(
  name: keyof typeof ownershipCases,
  rpc: Rpc,
): Promise<Recording> {
  const probe: OwnershipCase = ownershipCases[name];
  const { mint, wallet, expected } = probe;
  let recording: Recording | undefined;
  const capture: Rpc = async (method, params) => {
    if (method !== "getMultipleAccounts" || recording) throw Error("Expected one ownership read");
    const { context, value } = (await rpc(method, params)) as {
      context: { slot: number };
      value: Account[];
    };
    if (!Number.isSafeInteger(context?.slot) || context.slot <= 0 || value.length !== 4)
      throw Error("Incomplete ownership snapshot");
    const accounts = value.map((account) => {
      if (account === null) return null;
      const { data, owner, executable } = account;
      if (data[1] !== "base64" || typeof executable !== "boolean" || !owner)
        throw Error("Invalid ownership account");
      return { data, owner, executable };
    });
    if (accounts[1]?.owner !== probe.program) throw Error(`${name}'s mint is not owned by ${probe.program}`);
    if (!accounts[probe.curve ? 3 : 2]) throw Error("Missing ownership evidence");
    if (probe.curve) assertCurveAsRecorded(name, accounts[3], probe.curve);
    recording = { slot: context.slot, addresses: params[0] as string[], accounts };
    return { value: accounts };
  };
  const allowed = await ownsToken("mainnet", capture, wallet, mint);
  if (!recording || allowed !== expected) throw Error(`Unexpected ownership for ${name}`);
  return recording;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const url = process.env.MAINNET_RPC_URL;
  if (!url) throw Error("Set MAINNET_RPC_URL to record ownership fixtures");
  const rpc = jsonRpc(url);
  const dir = new URL("../test/fixtures/ownership/", import.meta.url);
  await mkdir(dir, { recursive: true });
  for (const name of Object.keys(ownershipCases) as (keyof typeof ownershipCases)[]) {
    const record = await recordOwnershipFixture(name, rpc);
    await writeFile(new URL(`${name}.json`, dir), `${JSON.stringify(record, null, 2)}\n`);
    console.log(name, record.slot);
  }
}
