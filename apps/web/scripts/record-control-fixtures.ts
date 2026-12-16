import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { jsonRpc } from "../src/server/purchases/clients.ts";
import type { Rpc } from "../src/server/tokenVerdicts.ts";

// Mainnet snapshots of the tokens the widened ownership rule is designed against: for each, every account the rule
// reads to find the token's controller. Each case states what its accounts read as; recording refuses a snapshot that
// reads otherwise and names the field. Layouts: pump.fun's pump.json, pump_amm.json and pump_fees.json IDLs
// (pump-public-docs) and Squads v4's published IDL. Re-record from apps/web with
// MAINNET_RPC_URL=<mainnet RPC> pnpm exec tsx scripts/record-control-fixtures.ts
const metadata = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const pump = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const pumpSwap = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const pumpFees = "pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ";
const squads = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";
const classic = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const token22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const wsol = "So11111111111111111111111111111111111111112";
/** 32 zero bytes: the System Program's address, read as "nobody" in a creator, admin or quote field. */
export const zeroAddress = "11111111111111111111111111111111";
export const pumpMintAuthority = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM";
const brokQuote = "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh";

const discriminator = {
  curve: [23, 183, 248, 55, 96, 216, 172, 96],
  pool: [241, 154, 109, 4, 17, 177, 109, 188],
  sharing: [216, 74, 9, 0, 56, 140, 93, 75],
  multisig: [224, 116, 121, 186, 68, 161, 79, 236],
};
// Byte offsets, discriminator included.
const curveAt = { complete: 48, creator: 49, quote: 83, holderReward: 124 };
const poolAt = { baseMint: 43, coinCreator: 211, holderReward: 270 };
const sharingAt = {
  version: 9,
  status: 10,
  mint: 11,
  admin: 43,
  revoked: 75,
  count: 76,
  first: 80,
  size: 34,
};
// createKey, configAuthority, threshold u16, timeLock u32, transactionIndex u64, staleTransactionIndex u64, then
// rentCollector: Option<Pubkey>, bump, members: Vec<Member>.
const multisigAt = { threshold: 72, rentCollector: 94 };

export type ControlFacts = {
  program: string;
  /** Metaplex metadata's update authority, or the Token-2022 metadata extension's; null when neither exists. */
  updateAuthority: string | null;
  curve: { size: number; complete: boolean; creator: string; quote: string; holderReward: boolean } | null;
  pool: { coinCreator: string; holderReward: boolean } | null;
  sharing: {
    version: number;
    status: "Paused" | "Active";
    admin: string;
    revoked: boolean;
    shareholders: [string, number][];
  } | null;
  /** The Squads v4 multisig whose vault `vault` is the update authority. */
  squads: { multisig: string; vault: number; threshold: number; members: number } | null;
};
export type ControlCase = {
  mint: string;
  /** The token's controller under ticket 298's design, and how it proves itself; null for nobody. */
  controller: {
    rule: "update authority" | "pump.fun creator" | "fee-sharing admin";
    address: string;
    proof: "wallet" | "squads memo";
  } | null;
  facts: ControlFacts;
};

const noPump = { curve: null, pool: null, sharing: null };
export const controlCases = {
  bonk: {
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    controller: {
      rule: "update authority",
      address: "9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw",
      proof: "wallet",
    },
    facts: {
      program: classic,
      updateAuthority: "9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw",
      ...noPump,
      squads: null,
    },
  },
  pengu: {
    mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv",
    controller: {
      rule: "update authority",
      address: "GziA3ZgkmnUcK9vuscnDpzLTcpHTSnmyQ6JwPKP5oSkR",
      proof: "squads memo",
    },
    facts: {
      program: classic,
      updateAuthority: "GziA3ZgkmnUcK9vuscnDpzLTcpHTSnmyQ6JwPKP5oSkR",
      ...noPump,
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
    controller: {
      rule: "update authority",
      address: "AwRwpCB1rTTbs1LCFm2NgmvDWwk2SPuPLsV7mCVQuQ9f",
      proof: "squads memo",
    },
    facts: {
      program: classic,
      updateAuthority: "AwRwpCB1rTTbs1LCFm2NgmvDWwk2SPuPLsV7mCVQuQ9f",
      ...noPump,
      squads: {
        multisig: "GDrreQEEHxfQsvjTnqmeJCDFLZ55JE8EestcQrgyTixh",
        vault: 0,
        threshold: 3,
        members: 6,
      },
    },
  },
  justmemecoin: {
    mint: "GktkoZT6YmjDiRoJewoMVLeTCW3o2ZRvpmc659hpump",
    controller: {
      rule: "pump.fun creator",
      address: "GpTXmkdvrTajqkzX1fBmC4BUjSboF9dHgfnqPqj8WAc4",
      proof: "wallet",
    },
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: {
        size: 150,
        complete: false,
        creator: "GpTXmkdvrTajqkzX1fBmC4BUjSboF9dHgfnqPqj8WAc4",
        quote: zeroAddress,
        holderReward: false,
      },
      pool: null,
      sharing: null,
      squads: null,
    },
  },
  pino: {
    mint: "6d9fD5SxvN4DAG4SHQD8pebm8TM6XeSbYezPDjdapump",
    controller: {
      rule: "pump.fun creator",
      address: "2ptU2tfNCkF3Q3P9ukTVVf841NBGzmYaqsUzmnjN2Vmw",
      proof: "wallet",
    },
    facts: {
      program: token22,
      updateAuthority: zeroAddress,
      curve: {
        size: 206,
        complete: true,
        creator: "2ptU2tfNCkF3Q3P9ukTVVf841NBGzmYaqsUzmnjN2Vmw",
        quote: zeroAddress,
        holderReward: false,
      },
      pool: { coinCreator: "2ptU2tfNCkF3Q3P9ukTVVf841NBGzmYaqsUzmnjN2Vmw", holderReward: false },
      sharing: null,
      squads: null,
    },
  },
  troll: {
    mint: "5UUH9RTDiSpq6HKS6bp4NdU9PNJpXRXuiw6ShBTBhgH2",
    // Graduated: the pool's coin_creator decides, and it no longer matches the curve's creator.
    controller: {
      rule: "pump.fun creator",
      address: "hQmkJVU4iWgxCHZvVACpVPa1KN28oGxXpRmcYzYNwck",
      proof: "wallet",
    },
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: {
        size: 150,
        complete: true,
        creator: "AB5EUPJjBSAoGqWCAQ3EHPSTbBarsAMEf6TJi7tibo2D",
        quote: zeroAddress,
        holderReward: false,
      },
      pool: { coinCreator: "hQmkJVU4iWgxCHZvVACpVPa1KN28oGxXpRmcYzYNwck", holderReward: false },
      sharing: null,
      squads: null,
    },
  },
  brok: {
    mint: "2eqFvLZTCUNxNPSKVdcpjFPuudvP44fHSQVJHyVgETCH",
    // Paired with a token other than SOL, so its pool's address takes that quote mint. The revoked admin gave every
    // share to another wallet and still controls the token (Ailton, 2026-12-16).
    controller: {
      rule: "fee-sharing admin",
      address: "D9gQ6RhKEpnobPBUdWY5bPQt2p3zGk3iVz6ChpUi2ArA",
      proof: "wallet",
    },
    facts: {
      program: token22,
      updateAuthority: zeroAddress,
      curve: {
        size: 206,
        complete: true,
        creator: "5nUp57eWuazkuwpTBjSaChoqPhiqhWxcvSJCKCa4fRc1",
        quote: brokQuote,
        holderReward: false,
      },
      pool: { coinCreator: "5nUp57eWuazkuwpTBjSaChoqPhiqhWxcvSJCKCa4fRc1", holderReward: false },
      sharing: {
        version: 2,
        status: "Active",
        admin: "D9gQ6RhKEpnobPBUdWY5bPQt2p3zGk3iVz6ChpUi2ArA",
        revoked: true,
        shareholders: [["BHmQL25aX2HhY2o6zrdJAVomzfkPGH9TAzpYSW1hoWVo", 10_000]],
      },
      squads: null,
    },
  },
  pumpcade: {
    mint: "Eg2ymQ2aQqjMcibnmTt8erC6Tvk9PVpJZCxvVPJz2agu",
    controller: {
      rule: "fee-sharing admin",
      address: "5RQXPWPaLZ7kE8X29BkWeYknV3CMoZ6e7dVRNGkmak8i",
      proof: "wallet",
    },
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: {
        size: 150,
        complete: true,
        creator: "5wg5qzRPTtkgznVZiDbvRQSm6QEaYTmnKAcSsjWSP9TX",
        quote: zeroAddress,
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
    controller: {
      rule: "fee-sharing admin",
      address: "2ukWGyTkmnE5M1ZBJky4NPc2BH2F4rQ51hy6wgHNbNtV",
      proof: "wallet",
    },
    facts: {
      program: token22,
      updateAuthority: zeroAddress,
      curve: {
        size: 206,
        complete: true,
        creator: "3pzELs2dcLH266kjQxdEykktJcqUaDd5fDeKMyiPhaDV",
        quote: zeroAddress,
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
    controller: null,
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: {
        size: 256,
        complete: true,
        creator: "AU8iyXCzvQs8FJWby368UmCKdjGdjFd3BAziKFKRuqQf",
        quote: zeroAddress,
        holderReward: true,
      },
      pool: { coinCreator: "AU8iyXCzvQs8FJWby368UmCKdjGdjFd3BAziKFKRuqQf", holderReward: true },
      sharing: { version: 2, status: "Paused", admin: zeroAddress, revoked: true, shareholders: [] },
      squads: null,
    },
  },
  fartcoin: {
    mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    controller: null,
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: { size: 150, complete: true, creator: zeroAddress, quote: zeroAddress, holderReward: false },
      pool: null,
      sharing: null,
      squads: null,
    },
  },
  pnut: {
    mint: "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump",
    controller: null,
    facts: {
      program: classic,
      updateAuthority: pumpMintAuthority,
      curve: { size: 150, complete: true, creator: zeroAddress, quote: zeroAddress, holderReward: false },
      pool: null,
      sharing: null,
      squads: null,
    },
  },
} satisfies Record<string, ControlCase>;

type Account = { owner: string; executable: boolean; data: [string, "base64"] } | null;
export type Recording = { slot: number; addresses: string[]; accounts: Account[] };

const encode = (key: string) => Buffer.from(getAddressEncoder().encode(address(key)));
const decode = (data: Buffer, at: number) => getAddressDecoder().decode(data.subarray(at, at + 32));
const pda = async (program: string, seeds: (string | Uint8Array)[]) =>
  (await getProgramDerivedAddress({ programAddress: address(program), seeds }))[0] as string;

/**
 * mint, Metaplex metadata, pump.fun curve, fee-sharing config, canonical PumpSwap pool, and the multisig if any. The
 * pool's address needs the curve's quote mint (zero for SOL): taken from the case, so a recording is one read.
 */
export async function controlAddresses({ mint, facts }: ControlCase): Promise<string[]> {
  const m = encode(mint);
  const quote = facts.curve && facts.curve.quote !== zeroAddress ? facts.curve.quote : wsol;
  const poolAuthority = await pda(pump, ["pool-authority", m]);
  return [
    mint,
    await pda(metadata, ["metadata", encode(metadata), m]),
    await pda(pump, ["bonding-curve", m]),
    await pda(pumpFees, ["sharing-config", m]),
    await pda(pumpSwap, ["pool", Uint8Array.of(0, 0), encode(poolAuthority), m, encode(quote)]),
    ...(facts.squads ? [facts.squads.multisig] : []),
  ];
}

function bytesOf(account: Account, owner: string, kind?: keyof typeof discriminator) {
  if (account?.owner !== owner) return null;
  const data = Buffer.from(account.data[0], "base64");
  return !kind || data.subarray(0, 8).equals(Buffer.from(discriminator[kind])) ? data : null;
}

/** The Token-2022 metadata extension's update authority, walking the mint's extensions as ownership.ts does. */
function token22Authority(mint: Buffer) {
  if (mint[165] !== 1) return null;
  for (let i = 166; i + 4 <= mint.length; ) {
    const type = mint.readUInt16LE(i),
      size = mint.readUInt16LE(i + 2);
    i += 4;
    if (!type || i + size > mint.length) return null;
    if (type === 19) return size >= 64 ? decode(mint, i) : null;
    i += size;
  }
  return null;
}

async function vaultIndex(multisig: string, vault: string | null) {
  for (let i = 0; i < 256; i++)
    if ((await pda(squads, ["multisig", encode(multisig), "vault", Uint8Array.of(i)])) === vault) return i;
  return null;
}

export async function readControlFacts(probe: ControlCase, { accounts }: Recording): Promise<ControlFacts> {
  const [mintAccount, metadataAccount, curveAccount, sharingAccount, poolAccount, multisigAccount] = accounts;
  const mint = Buffer.from(mintAccount?.data[0] ?? "", "base64");
  const record = bytesOf(metadataAccount, metadata);
  const updateAuthority =
    record?.[0] === 4 ? decode(record, 1) : mintAccount?.owner === token22 ? token22Authority(mint) : null;
  const curve = bytesOf(curveAccount, pump, "curve");
  const pool = bytesOf(poolAccount, pumpSwap, "pool");
  const sharing = bytesOf(sharingAccount, pumpFees, "sharing");
  const multisig = bytesOf(multisigAccount ?? null, squads, "multisig");
  const squadsFacts = probe.facts.squads;
  let vault: number | null = null;
  if (multisig && squadsFacts) vault = await vaultIndex(squadsFacts.multisig, updateAuthority);
  const rentCollectorSize = multisig?.[multisigAt.rentCollector] === 1 ? 33 : 1;
  return {
    program: mintAccount?.owner ?? zeroAddress,
    updateAuthority,
    curve: curve && {
      size: curve.length,
      complete: curve[curveAt.complete] === 1,
      creator: decode(curve, curveAt.creator),
      quote: curve.length >= curveAt.quote + 32 ? decode(curve, curveAt.quote) : zeroAddress,
      holderReward: curve[curveAt.holderReward] === 1,
    },
    pool:
      pool && decode(pool, poolAt.baseMint) === probe.mint
        ? { coinCreator: decode(pool, poolAt.coinCreator), holderReward: pool[poolAt.holderReward] === 1 }
        : null,
    sharing:
      sharing && decode(sharing, sharingAt.mint) === probe.mint
        ? {
            version: sharing[sharingAt.version],
            status: sharing[sharingAt.status] === 1 ? "Active" : "Paused",
            admin: decode(sharing, sharingAt.admin),
            revoked: sharing[sharingAt.revoked] === 1,
            shareholders: Array.from(
              { length: sharing.readUInt32LE(sharingAt.count) },
              (_, k): [string, number] => {
                const at = sharingAt.first + sharingAt.size * k;
                return [decode(sharing, at), sharing.readUInt16LE(at + 32)];
              },
            ),
          }
        : null,
    squads:
      multisig && squadsFacts && vault !== null
        ? {
            multisig: squadsFacts.multisig,
            vault,
            threshold: multisig.readUInt16LE(multisigAt.threshold),
            members: multisig.readUInt32LE(multisigAt.rentCollector + rentCollectorSize + 1),
          }
        : null,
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

export async function recordControlFixture(name: keyof typeof controlCases, rpc: Rpc): Promise<Recording> {
  const probe: ControlCase = controlCases[name];
  const addresses = await controlAddresses(probe);
  const { context, value } = (await rpc("getMultipleAccounts", [
    addresses,
    { commitment: "confirmed", encoding: "base64" },
  ])) as { context?: { slot: number }; value: Account[] };
  if (
    !context ||
    !Number.isSafeInteger(context.slot) ||
    context.slot <= 0 ||
    value?.length !== addresses.length
  )
    throw Error("Incomplete control snapshot");
  const accounts = value.map((a) => {
    if (a === null) return null;
    if (a.data[1] !== "base64" || typeof a.executable !== "boolean" || !a.owner)
      throw Error("Invalid control account");
    return { data: a.data, owner: a.owner, executable: a.executable };
  });
  const recording = { slot: context.slot, addresses, accounts };
  const wrong = differences(await readControlFacts(probe, recording), probe.facts, "");
  if (wrong.length) throw Error(`${name}: ${wrong.join("; ")}`);
  return recording;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const url = process.env.MAINNET_RPC_URL;
  if (!url) throw Error("Set MAINNET_RPC_URL to record control fixtures");
  const rpc = jsonRpc(url);
  const dir = new URL("../test/fixtures/control/", import.meta.url);
  await mkdir(dir, { recursive: true });
  const only = process.argv.slice(2);
  for (const name of Object.keys(controlCases) as (keyof typeof controlCases)[]) {
    if (only.length && !only.includes(name)) continue;
    const record = await recordControlFixture(name, rpc);
    await writeFile(new URL(`${name}.json`, dir), `${JSON.stringify(record, null, 2)}\n`);
    console.log(name, record.slot);
  }
}
