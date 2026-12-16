import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { jsonRpc } from "../src/server/purchases/clients.ts";
import type { Rpc } from "../src/server/tokenVerdicts.ts";

// Mainnet snapshots of the tokens the widened claim rule is designed against. Each case states what its accounts read
// as; recording refuses a snapshot that reads otherwise and names the field. Layouts: pump.fun's pump.json,
// pump_amm.json and pump_fees.json IDLs (pump-public-docs) and Squads v4's published IDL.
const metadata = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const pump = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const pumpSwap = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const pumpFees = "pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ";
const squads = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";
const classic = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const token22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const wsol = "So11111111111111111111111111111111111111112";
const none = "11111111111111111111111111111111";
const pumpMintAuthority = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM";

const discriminator = {
  curve: [23, 183, 248, 55, 96, 216, 172, 96],
  pool: [241, 154, 109, 4, 17, 177, 109, 188],
  sharing: [216, 74, 9, 0, 56, 140, 93, 75],
  multisig: [224, 116, 121, 186, 68, 161, 79, 236],
};

export type ClaimFacts = {
  program: string;
  /** Metaplex metadata's update authority, or the Token-2022 metadata extension's; null when neither exists. */
  updateAuthority: string | null;
  curve: { size: number; complete: boolean; creator: string; holderReward: boolean } | null;
  pool: { coinCreator: string; holderReward: boolean } | null;
  sharing: {
    version: number;
    status: "Paused" | "Active";
    admin: string;
    revoked: boolean;
    shareholders: [string, number][];
  } | null;
  squads: { multisig: string; vault: number; threshold: number; members: number } | null;
};
export type ClaimCase = {
  mint: string;
  /** The Squads v4 multisig whose vault controls the token, when one does. */
  multisig?: string;
  /** Who may claim the page under ticket 298's rule, and by which controller; null for nobody. */
  claimant: { rule: "update authority" | "pump.fun creator" | "fee-sharing admin"; address: string } | null;
  facts: ClaimFacts;
};

export const claimCases = {
  pengu: {
    mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv",
    multisig: "739M9u2TU2Fe9TeHmyNenhAFDsV6z7eLun7ywTmg3rpd",
    claimant: { rule: "update authority", address: "GziA3ZgkmnUcK9vuscnDpzLTcpHTSnmyQ6JwPKP5oSkR" },
    facts: {
      program: classic,
      updateAuthority: "GziA3ZgkmnUcK9vuscnDpzLTcpHTSnmyQ6JwPKP5oSkR",
      curve: null,
      pool: null,
      sharing: null,
      squads: {
        multisig: "739M9u2TU2Fe9TeHmyNenhAFDsV6z7eLun7ywTmg3rpd",
        vault: 0,
        threshold: 2,
        members: 3,
      },
    },
  },
  moonbirds: {
    mint: "G7vQWurMkMMm2dU3iZpXYFTHT9Biio4F4gZCrwFpKNwG",
    multisig: "GDrreQEEHxfQsvjTnqmeJCDFLZ55JE8EestcQrgyTixh",
    claimant: { rule: "update authority", address: "AwRwpCB1rTTbs1LCFm2NgmvDWwk2SPuPLsV7mCVQuQ9f" },
    facts: {
      program: classic,
      updateAuthority: "AwRwpCB1rTTbs1LCFm2NgmvDWwk2SPuPLsV7mCVQuQ9f",
      curve: null,
      pool: null,
      sharing: null,
      squads: {
        multisig: "GDrreQEEHxfQsvjTnqmeJCDFLZ55JE8EestcQrgyTixh",
        vault: 0,
        threshold: 3,
        members: 6,
      },
    },
  },
  pumpcade: {
    mint: "Eg2ymQ2aQqjMcibnmTt8erC6Tvk9PVpJZCxvVPJz2agu",
    claimant: { rule: "fee-sharing admin", address: "5RQXPWPaLZ7kE8X29BkWeYknV3CMoZ6e7dVRNGkmak8i" },
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: {
        size: 150,
        complete: true,
        creator: "5wg5qzRPTtkgznVZiDbvRQSm6QEaYTmnKAcSsjWSP9TX",
        holderReward: false,
      },
      pool: { coinCreator: "5wg5qzRPTtkgznVZiDbvRQSm6QEaYTmnKAcSsjWSP9TX", holderReward: false },
      sharing: {
        version: 2,
        status: "Active",
        admin: "5RQXPWPaLZ7kE8X29BkWeYknV3CMoZ6e7dVRNGkmak8i",
        revoked: false,
        shareholders: [["5RQXPWPaLZ7kE8X29BkWeYknV3CMoZ6e7dVRNGkmak8i", 10_000]],
      },
      squads: null,
    },
  },
  "twostrangers-sharing": {
    mint: "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump",
    claimant: { rule: "fee-sharing admin", address: "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV" },
    facts: {
      program: token22,
      updateAuthority: none,
      curve: {
        size: 206,
        complete: true,
        creator: "3pzELs2dcLH266kjQxdEykktJcqUaDd5fDeKMyiPhaDV",
        holderReward: false,
      },
      pool: { coinCreator: "3pzELs2dcLH266kjQxdEykktJcqUaDd5fDeKMyiPhaDV", holderReward: false },
      sharing: {
        version: 2,
        status: "Active",
        admin: "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV",
        revoked: true,
        shareholders: [["2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV", 10_000]],
      },
      squads: null,
    },
  },
  neet: {
    mint: "Ce2gx9KGXJ6C9Mp5b5x1sn9Mg87JwEbrQby4Zqo3pump",
    claimant: null,
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: {
        size: 256,
        complete: true,
        creator: "AU8iyXCzvQs8FJWby368UmCKdjGdjFd3BAziKFKRuqQf",
        holderReward: true,
      },
      pool: { coinCreator: "AU8iyXCzvQs8FJWby368UmCKdjGdjFd3BAziKFKRuqQf", holderReward: true },
      sharing: { version: 2, status: "Paused", admin: none, revoked: true, shareholders: [] },
      squads: null,
    },
  },
  fartcoin: {
    mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    claimant: null,
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: { size: 150, complete: true, creator: none, holderReward: false },
      pool: null,
      sharing: null,
      squads: null,
    },
  },
  pnut: {
    mint: "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump",
    claimant: null,
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: { size: 150, complete: true, creator: none, holderReward: false },
      pool: null,
      sharing: null,
      squads: null,
    },
  },
} satisfies Record<string, ClaimCase>;

type Account = { owner: string; executable: boolean; data: [string, "base64"] } | null;
export type Recording = { slot: number; addresses: string[]; accounts: Account[] };

const encode = (key: string) => Buffer.from(getAddressEncoder().encode(address(key)));
const decode = (data: Buffer, at: number) => getAddressDecoder().decode(data.subarray(at, at + 32));
const pda = async (program: string, seeds: (string | Uint8Array)[]) =>
  (await getProgramDerivedAddress({ programAddress: address(program), seeds }))[0] as string;

/** mint, Metaplex metadata, pump.fun curve, fee-sharing config, canonical PumpSwap pool, and the multisig if any. */
export async function claimAddresses({ mint, multisig }: ClaimCase): Promise<string[]> {
  const m = encode(mint);
  const poolAuthority = await pda(pump, ["pool-authority", m]);
  return [
    mint,
    await pda(metadata, ["metadata", encode(metadata), m]),
    await pda(pump, ["bonding-curve", m]),
    await pda(pumpFees, ["sharing-config", m]),
    await pda(pumpSwap, ["pool", Uint8Array.of(0, 0), encode(poolAuthority), m, encode(wsol)]),
    ...(multisig ? [multisig] : []),
  ];
}

function bytesOf(account: Account, owner: string, kind?: keyof typeof discriminator) {
  if (account?.owner !== owner) return null;
  const data = Buffer.from(account.data[0], "base64");
  return !kind || data.subarray(0, 8).equals(Buffer.from(discriminator[kind])) ? data : null;
}

function token22Authority(mint: Buffer) {
  for (let i = 166; i + 4 <= mint.length; ) {
    const type = mint.readUInt16LE(i),
      size = mint.readUInt16LE(i + 2);
    i += 4;
    if (type === 19) return decode(mint, i);
    if (!type) break;
    i += size;
  }
  return null;
}

export async function readClaimFacts(probe: ClaimCase, { accounts }: Recording): Promise<ClaimFacts> {
  const [mintAccount, record, curveAccount, sharingAccount, poolAccount, multisigAccount] = accounts;
  const mint = Buffer.from(mintAccount?.data[0] ?? "", "base64");
  const md = bytesOf(record, metadata);
  const updateAuthority =
    md?.[0] === 4 ? decode(md, 1) : mintAccount?.owner === token22 ? token22Authority(mint) : null;
  const c = bytesOf(curveAccount, pump, "curve");
  const p = bytesOf(poolAccount, pumpSwap, "pool");
  const s = bytesOf(sharingAccount, pumpFees, "sharing");
  const ms = bytesOf(multisigAccount ?? null, squads, "multisig");
  let squadsFacts: ClaimFacts["squads"] = null;
  if (ms && probe.multisig) {
    // createKey, configAuthority, threshold u16 at 72, timeLock, transactionIndex, staleTransactionIndex, then
    // rentCollector: Option<Pubkey> at 94, bump, members: Vec<Member>.
    const rentCollector = ms[94] === 1 ? 33 : 1;
    let vault = -1;
    for (let i = 0; i < 256 && vault < 0; i++)
      if (
        (await pda(squads, ["multisig", encode(probe.multisig), "vault", Uint8Array.of(i)])) ===
        updateAuthority
      )
        vault = i;
    squadsFacts = {
      multisig: probe.multisig,
      vault,
      threshold: ms.readUInt16LE(72),
      members: ms.readUInt32LE(94 + rentCollector + 1),
    };
  }
  return {
    program: mintAccount?.owner ?? none,
    updateAuthority,
    curve: c && { size: c.length, complete: c[48] === 1, creator: decode(c, 49), holderReward: c[124] === 1 },
    pool:
      p && decode(p, 43) === probe.mint ? { coinCreator: decode(p, 211), holderReward: p[270] === 1 } : null,
    sharing: s && {
      version: s[9],
      status: s[10] === 1 ? "Active" : "Paused",
      admin: decode(s, 43),
      revoked: s[75] === 1,
      shareholders: Array.from({ length: s.readUInt32LE(76) }, (_, k): [string, number] => [
        decode(s, 80 + 34 * k),
        s.readUInt16LE(112 + 34 * k),
      ]),
    },
    squads: squadsFacts,
  };
}

function differences(actual: unknown, expected: unknown, path: string): string[] {
  if (actual && expected && typeof actual === "object" && typeof expected === "object")
    return Object.keys({ ...actual, ...expected }).flatMap((key) =>
      differences(
        (actual as Record<string, unknown>)[key],
        (expected as Record<string, unknown>)[key],
        path ? `${path}.${key}` : key,
      ),
    );
  return actual === expected ? [] : [`${path} reads ${String(actual)}, not ${String(expected)}`];
}

export async function recordClaimFixture(name: keyof typeof claimCases, rpc: Rpc): Promise<Recording> {
  const probe: ClaimCase = claimCases[name];
  const addresses = await claimAddresses(probe);
  const { context, value } = (await rpc("getMultipleAccounts", [
    addresses,
    { commitment: "confirmed", encoding: "base64" },
  ])) as { context?: { slot: number }; value: Account[] };
  if (
    !Number.isSafeInteger(context?.slot) ||
    !context ||
    context.slot <= 0 ||
    value?.length !== addresses.length
  )
    throw Error("Incomplete claim snapshot");
  const accounts = value.map((a) => {
    if (a === null) return null;
    if (a.data[1] !== "base64" || typeof a.executable !== "boolean" || !a.owner)
      throw Error("Invalid claim account");
    return { data: a.data, owner: a.owner, executable: a.executable };
  });
  const recording = { slot: context.slot, addresses, accounts };
  const wrong = differences(await readClaimFacts(probe, recording), probe.facts, "");
  if (wrong.length) throw Error(`${name}: ${wrong.join("; ")}`);
  return recording;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const url = process.env.MAINNET_RPC_URL;
  if (!url) throw Error("Set MAINNET_RPC_URL to record claim fixtures");
  const rpc = jsonRpc(url);
  const dir = new URL("../test/fixtures/claims/", import.meta.url);
  await mkdir(dir, { recursive: true });
  for (const name of Object.keys(claimCases) as (keyof typeof claimCases)[]) {
    const record = await recordClaimFixture(name, rpc);
    await writeFile(new URL(`${name}.json`, dir), `${JSON.stringify(record, null, 2)}\n`);
    console.log(name, record.slot);
  }
}
