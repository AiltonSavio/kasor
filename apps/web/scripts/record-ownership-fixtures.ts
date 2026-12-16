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
const twoStrangersCreator = "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV";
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
    wallet: authority,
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

function matchesCurve(name: string, account: Account, curve: NonNullable<OwnershipCase["curve"]>) {
  const data = Buffer.from(account?.data[0] ?? "", "base64");
  const creator = curve.creator ? Buffer.from(getAddressEncoder().encode(address(curve.creator))) : Buffer.alloc(32);
  if (
    account?.owner !== pump ||
    data.length !== curve.size ||
    data[48] !== (curve.complete ? 1 : 0) ||
    !data.subarray(49, 81).equals(creator)
  )
    throw Error(`The chain no longer shows ${name}'s curve as recorded: ${JSON.stringify(curve)}`);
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
    if (accounts[1]?.owner !== probe.program || !accounts[probe.curve ? 3 : 2])
      throw Error("Missing ownership evidence");
    if (probe.curve) matchesCurve(name, accounts[3], probe.curve);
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
