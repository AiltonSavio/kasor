import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { jsonRpc } from "../src/server/purchases/clients.ts";
import { ownsToken } from "../src/server/tokenPack/ownership.ts";
import type { Rpc } from "../src/server/tokenVerdicts.ts";

const authority = "9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw";
const cases = {
  bonk: {
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    wallet: authority,
    expected: true,
  },
  twostrangers: {
    mint: "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump",
    wallet: "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV",
    expected: true,
  },
  goat: {
    mint: "CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump",
    wallet: authority,
    expected: false,
  },
};

type Account = { owner: string; executable: boolean; data: [string, "base64"] } | null;
export type Recording = { slot: number; addresses: string[]; accounts: Account[] };

export async function recordOwnershipFixture(name: keyof typeof cases, rpc: Rpc): Promise<Recording> {
  const { mint, wallet, expected } = cases[name];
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
    if (!accounts[1] || !accounts[name === "bonk" ? 2 : 3]) throw Error("Missing ownership evidence");
    if (name === "goat") {
      const curve = Buffer.from(accounts[3]?.data[0] ?? "", "base64");
      if (curve.length !== 150 || !curve.subarray(49, 81).equals(Buffer.alloc(32)))
        throw Error("Expected a 150-byte GOAT curve with no creator");
    }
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
  for (const name of Object.keys(cases) as (keyof typeof cases)[]) {
    const record = await recordOwnershipFixture(name, rpc);
    await writeFile(new URL(`${name}.json`, dir), `${JSON.stringify(record, null, 2)}\n`);
    console.log(name, record.slot);
  }
}
