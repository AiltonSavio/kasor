import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getBase58Encoder,
  getProgramDerivedAddress,
  isAddress,
  isOffCurveAddress,
} from "@solana/kit";
import { shortAddress } from "@/lib/accountMenu";
import type { Network } from "@/lib/config";
import { type AccessRefusal, delegationMemo } from "@/lib/tokenPack/control";
import { READ_TX } from "../readTx";
import type { Rpc } from "../tokenVerdicts";

// Who may design a token's page and is owed its Owner share (docs/adr/0021): a wallet that one of the token's
// controllers is, or that a Squads v4 vault controller has named with a memo. Layouts: pump.fun's pump.json,
// pump_amm.json and pump_fees.json IDLs, Squads v4's IDL, Metaplex Token Metadata and Token-2022's metadata extension.
const metadata = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s";
const pump = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const pumpSwap = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const pumpFees = "pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ";
const SQUADS = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";
const system = "11111111111111111111111111111111";
const classic = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const extended = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const wsol = "So11111111111111111111111111111111111111112";
/** pump.fun's mint authority, the update authority of every coin it creates: it controls none of them. */
const pumpMintAuthority = "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM";

const discriminator = {
  curve: Buffer.of(23, 183, 248, 55, 96, 216, 172, 96),
  pool: Buffer.of(241, 154, 109, 4, 17, 177, 109, 188),
  sharing: Buffer.of(216, 74, 9, 0, 56, 140, 93, 75),
  multisig: Buffer.of(224, 116, 121, 186, 68, 161, 79, 236),
};
// Byte offsets, discriminator included.
const curveAt = { complete: 48, creator: 49, quote: 83, holderReward: 124 };
const poolAt = { baseMint: 43, coinCreator: 211, holderReward: 270 };
const sharingAt = { version: 9, status: 10, mint: 11, admin: 43 };

export type Controller = {
  rule: "update authority" | "pump.fun creator" | "fee-sharing admin";
  address: string;
  /** How the controller proves itself: it signs as a wallet, or it is a Squads v4 vault that names a wallet. */
  proof: "wallet" | "squads memo";
};
/** A wallet a Squads v4 vault named with a memo, as stored: the newest for its (mint, vault) is the only one kept. */
export type Delegation = {
  mint: string;
  vault: string;
  multisig: string;
  index: number;
  delegate: string;
  slot: number;
};
export type Refusal = AccessRefusal & { allowed: false };
export type Access = { allowed: true; controller: Controller } | Refusal;

type Account = { owner: string; executable: boolean; data: [string, string] } | null;
const encode = (key: string) => Buffer.from(getAddressEncoder().encode(address(key)));
const decode = (data: Buffer, at: number) => getAddressDecoder().decode(data.subarray(at, at + 32)) as string;
const pda = async (program: string, seeds: (string | Uint8Array)[]) =>
  (await getProgramDerivedAddress({ programAddress: address(program), seeds }))[0] as string;
/** The account's bytes when the program owns it (and it opens with the discriminator); empty otherwise. */
function bytesOf(a: Account | undefined, program: string, kind?: keyof typeof discriminator) {
  const data =
    a?.owner === program && !a.executable && a.data[1] === "base64"
      ? Buffer.from(a.data[0], "base64")
      : Buffer.alloc(0);
  return kind && !data.subarray(0, 8).equals(discriminator[kind]) ? Buffer.alloc(0) : data;
}
async function accounts(rpc: Rpc, keys: string[]) {
  const { value } = (await rpc("getMultipleAccounts", [
    keys,
    { commitment: "confirmed", encoding: "base64" },
  ])) as { value: Account[] };
  if (value?.length !== keys.length) throw Error("Incomplete ownership read");
  return value;
}

/** The Token-2022 metadata extension's update authority, when the extension is the mint's own. */
function extensionAuthority(data: Buffer, mint: Buffer) {
  if (data[165] !== 1) return null;
  for (let i = 166; i + 4 <= data.length; ) {
    const type = data.readUInt16LE(i),
      size = data.readUInt16LE(i + 2);
    i += 4;
    if (!type || i + size > data.length) return null;
    if (type === 19) return size >= 80 && data.subarray(i + 32, i + 64).equals(mint) ? decode(data, i) : null;
    i += size;
  }
  return null;
}

const incinerator = "1nc1nerator11111111111111111111111111111111";
/** A plain wallet: on the curve, not a program's or a burn address, with no account or a system-owned one. */
const plainWallet = (key: string, account: Account | undefined) =>
  key !== system &&
  key !== incinerator &&
  !isOffCurveAddress(address(key)) &&
  (!account || (account.owner === system && !account.executable));

type Control = { controllers: Controller[]; nobody?: Refusal };
const nobody = (reason: "no-controller" | "holder-rewards", why: string): Refusal => ({
  allowed: false,
  reason,
  words: `Nobody can set up this token's page: ${why}. Its Packs still sell from Kasor's own page.`,
});

/**
 * Reads, in two steps, who controls a mint: mint, metadata, curve and fee-sharing config, then the PumpSwap pool the
 * curve's quote mint names (and any multisig a delegation names). Throws when the chain cannot be read.
 */
async function readControl(rpc: Rpc, wallet: string, mint: string, multisigs: string[]) {
  const m = encode(mint);
  const [meta, curve, sharing, poolAuthority] = await Promise.all([
    pda(metadata, ["metadata", encode(metadata), m]),
    pda(pump, ["bonding-curve", m]),
    pda(pumpFees, ["sharing-config", m]),
    pda(pump, ["pool-authority", m]),
  ]);
  const [signer, token, record, bond, config] = await accounts(rpc, [wallet, mint, meta, curve, sharing]);
  const isClassic = token?.owner === classic;
  const data = bytesOf(token, isClassic ? classic : extended);
  if (data[45] !== 1 || !(data.length === 82 || (!isClassic && data[165] === 1)))
    return { signer, token: false as const };
  const curveBytes = bytesOf(bond, pump, "curve");
  const bc = curveBytes.length >= curveAt.creator + 32 ? curveBytes : Buffer.alloc(0);
  const quote =
    bc.length >= curveAt.quote + 32 && decode(bc, curveAt.quote) !== system
      ? decode(bc, curveAt.quote)
      : wsol;
  const poolKey = bc.length
    ? await pda(pumpSwap, ["pool", Uint8Array.of(0, 0), encode(poolAuthority), m, encode(quote)])
    : undefined;
  const second = [...(poolKey ? [poolKey] : []), ...multisigs];
  const read = second.length ? await accounts(rpc, second) : [];
  const poolBytes = poolKey ? bytesOf(read[0], pumpSwap, "pool") : Buffer.alloc(0);
  const pool = poolBytes.length >= poolAt.coinCreator + 32 ? poolBytes : Buffer.alloc(0);
  const multisigAccounts = new Map(multisigs.map((key, i) => [key, read[i + (poolKey ? 1 : 0)]]));

  const controllers: Controller[] = [];
  const md = bytesOf(record, metadata);
  const authority = isClassic
    ? md[0] === 4 && md.subarray(33, 65).equals(m)
      ? decode(md, 1)
      : null
    : extensionAuthority(data, m);
  if (authority && ![system, incinerator, pumpMintAuthority].includes(authority))
    controllers.push({
      rule: "update authority",
      address: authority,
      proof: isOffCurveAddress(address(authority)) ? "squads memo" : "wallet",
    });

  let none: Refusal | undefined;
  if (bc.length && bc[curveAt.complete] <= 1) {
    const graduated = pool.length > 0 && pool.subarray(poolAt.baseMint, poolAt.baseMint + 32).equals(m);
    // After graduation pump.fun pays the creator fee to the pool's coin_creator, whatever the curve still says.
    const creator = graduated ? decode(pool, poolAt.coinCreator) : decode(bc, curveAt.creator);
    const cf = bytesOf(config, pumpFees, "sharing");
    if (bc[curveAt.holderReward] === 1 || (graduated && pool[poolAt.holderReward] === 1))
      none = nobody("holder-rewards", "pump.fun pays its creator fee to its holders");
    else if (creator === sharing) {
      const admin = cf.length > sharingAt.admin + 32 ? decode(cf, sharingAt.admin) : system;
      if (
        cf[sharingAt.version] === 2 &&
        cf[sharingAt.status] === 1 &&
        cf.subarray(sharingAt.mint, sharingAt.mint + 32).equals(m) &&
        admin !== system
      )
        controllers.push({
          rule: "fee-sharing admin",
          address: admin,
          proof: isOffCurveAddress(address(admin)) ? "squads memo" : "wallet",
        });
      else none = nobody("no-controller", "its pump.fun fee sharing is paused or has no admin");
    } else if (creator !== system && !isOffCurveAddress(address(creator)))
      controllers.push({ rule: "pump.fun creator", address: creator, proof: "wallet" });
    else if (creator !== system) none = nobody("no-controller", "its pump.fun creator is a program address");
  }
  const control: Control = {
    controllers,
    nobody: controllers.length
      ? undefined
      : (none ?? nobody("no-controller", "it has no update authority or pump.fun creator left")),
  };
  return { signer, token: true as const, control, multisigAccounts };
}

/** The vault index `index` of Squads v4 multisig `multisig`. */
const squadsVault = (multisig: string, index: number) =>
  pda(SQUADS, ["multisig", encode(multisig), "vault", Uint8Array.of(index)]);
const isMultisig = (a: Account | undefined) => bytesOf(a, SQUADS, "multisig").length > 0;

const cache = new Map<string, { expires: number; access: Access }>();
/**
 * May `wallet` design `mint`'s page? Read fresh from the chain on every call, except that `entry` lists may reuse an
 * answer for a minute. On devnet every wallet may. Throws when the chain cannot be read: never read as "may".
 */
export async function tokenAccess(
  network: Network,
  rpc: Rpc | undefined,
  wallet: string,
  mint: string,
  options: { entry?: boolean; delegations?: (mint: string) => Delegation[] } = {},
): Promise<Access> {
  const notWallet: Refusal = {
    allowed: false,
    reason: "not-a-wallet",
    words: "Sign in with a wallet: this address belongs to a program.",
  };
  if (!isAddress(wallet) || !isAddress(mint))
    return { allowed: false, reason: "not-a-token", words: "This isn't a token's mint." };
  if (network === "devnet")
    return { allowed: true, controller: { rule: "update authority", address: wallet, proof: "wallet" } };
  if (!plainWallet(wallet, undefined)) return notWallet;
  if (!rpc) throw Error("Ownership unavailable");
  const delegations = (options.delegations?.(mint) ?? []).filter((d) => d.delegate === wallet);
  // An answer is reused only for the same delegations: one read without them must not stand in for one with them.
  const key = JSON.stringify([wallet, mint, delegations.map((d) => [d.vault, d.multisig, d.index, d.slot])]),
    hit = options.entry && cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.access;
  const read = await readControl(rpc, wallet, mint, [...new Set(delegations.map((d) => d.multisig))]);
  let access: Access;
  if (!read.token)
    access = { allowed: false, reason: "not-a-token", words: "This isn't a token mint Kasor can read." };
  else if (!plainWallet(wallet, read.signer)) access = notWallet;
  else {
    const { controllers, nobody: none } = read.control;
    const own = controllers.find((c) => c.proof === "wallet" && c.address === wallet);
    let named: Controller | undefined;
    for (const c of controllers.filter((c) => c.proof === "squads memo"))
      for (const d of delegations)
        if (
          d.vault === c.address &&
          isMultisig(read.multisigAccounts.get(d.multisig)) &&
          (await squadsVault(d.multisig, d.index)) === c.address
        )
          named ??= c;
    const vault = controllers.find((c) => c.proof === "squads memo");
    const wallets = controllers.filter((c) => c.proof === "wallet");
    access =
      (own ?? named)
        ? { allowed: true, controller: (own ?? named) as Controller }
        : none
          ? none
          : vault && !wallets.length
            ? {
                allowed: false,
                reason: "multisig",
                vault: vault.address,
                words: `This token's ${vault.rule} ${shortAddress(vault.address)} is a program address. If it is a Squads v4 multisig vault, the multisig names who manages this page with one memo.`,
              }
            : {
                allowed: false,
                reason: "not-controller",
                ...(vault && { vault: vault.address }),
                words: `Only the token's ${controllers.map((c) => `${c.rule} ${shortAddress(c.address)}`).join(" or ")} can set up its page.`,
              };
  }
  if (options.entry) {
    if (cache.size >= 4096) cache.clear();
    cache.set(key, { expires: Date.now() + 60000, access });
  }
  return access;
}

const MEMO_V2 = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
type Json = Record<string, unknown>;
const obj = (v: unknown): Json | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : undefined;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Reads the delegation a Squads v4 vault made: a finalized, successful transaction in which Memo v2 ran, at the top
 * level or inside another instruction, with `vault` among its accounts and the text `delegationMemo(mint, wallet)`. Memo v2
 * fails unless every account given to it signed, and Squads v4 signs for a vault only in an approved, executed vault
 * transaction (or a spending limit's fixed transfer), so success means the multisig's threshold named `wallet`.
 */
export async function squadsDelegation(
  rpc: Rpc,
  request: { mint: string; wallet: string; vault: string; multisig: string; signature: string },
): Promise<{ delegation: Delegation } | Omit<AccessRefusal, "vault">> {
  const { mint, wallet, vault, multisig, signature } = request;
  if (!isAddress(multisig)) return { reason: "bad-proof", words: "Enter the Squads multisig's address." };
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature))
    return { reason: "bad-proof", words: "Enter the memo transaction's signature." };
  let index = (await squadsVault(multisig, 0)) === vault ? 0 : -1;
  const BATCH = 16;
  for (let start = 1; start < 256 && index < 0; start += BATCH) {
    const end = Math.min(256, start + BATCH);
    const derived = await Promise.all(
      Array.from({ length: end - start }, (_, k) => squadsVault(multisig, start + k)),
    );
    const hit = derived.indexOf(vault);
    if (hit >= 0) index = start + hit;
  }
  if (index < 0)
    return {
      reason: "not-the-vault",
      words: `None of this multisig's vaults is ${shortAddress(vault)}, the token's controller.`,
    };
  const [account] = await accounts(rpc, [multisig]);
  if (!isMultisig(account))
    return { reason: "not-squads", words: "This address isn't a Squads v4 multisig." };
  const tx = obj(await rpc("getTransaction", [signature, READ_TX]));
  const meta = obj(tx?.meta);
  const message = obj(obj(tx?.transaction)?.message);
  if (!tx || !meta || !message || typeof tx.slot !== "number")
    return {
      reason: "not-finalized",
      words: "Kasor can't find this transaction finalized yet. Try again in a minute.",
    };
  if (meta.err !== null)
    return { reason: "transaction-failed", words: "This transaction failed, so it named nobody." };
  const loaded = obj(meta.loadedAddresses);
  const keys = [...list(message.accountKeys), ...list(loaded?.writable), ...list(loaded?.readonly)].map(
    String,
  );
  const instructions = [
    ...list(message.instructions),
    ...list(meta.innerInstructions).flatMap((inner) => list(obj(inner)?.instructions)),
  ].map(obj);
  const text = Buffer.from(delegationMemo(mint, wallet));
  const named = instructions.some(
    (ix) =>
      ix &&
      keys[Number(ix.programIdIndex)] === MEMO_V2 &&
      list(ix.accounts).some((i) => keys[Number(i)] === vault) &&
      typeof ix.data === "string" &&
      Buffer.from(getBase58Encoder().encode(ix.data)).equals(text),
  );
  if (!named)
    return {
      reason: "no-memo",
      words: `This transaction has no Memo v2 signed by the vault ${shortAddress(vault)} with the text ${delegationMemo(mint, wallet)}.`,
    };
  return { delegation: { mint, vault, multisig, index, delegate: wallet, slot: tx.slot } };
}
