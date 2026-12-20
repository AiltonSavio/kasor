import { createHash } from "node:crypto";
import { type Address, address, getAddressDecoder } from "@solana/kit";
import type { Chain, RawAccount } from "./chain";

export const UPGRADEABLE_LOADER = address("BPFLoaderUpgradeab1e11111111111111111111111");
/** The programdata account starts with its state (4 bytes), the slot (8) and the upgrade authority (1 + 32). */
const PROGRAMDATA_HEADER = 45;

export function hashProgramData(data: Uint8Array): string {
  let end = data.length;
  while (end > PROGRAMDATA_HEADER && data[end - 1] === 0) end--;
  return createHash("sha256").update(data.subarray(PROGRAMDATA_HEADER, end)).digest("hex");
}

function readProgramDataSlot(data: Uint8Array): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(4, true);
}

type CachedProgram = { dataAddress: Address; slot: bigint; hash: string };

async function readProgramDataAddress(
  getAccount: (address: Address) => Promise<RawAccount | null>,
  program: Address,
): Promise<Address> {
  const account = await getAccount(program);
  if (!account || account.owner !== UPGRADEABLE_LOADER || account.data.length < 36 || account.data[0] !== 2)
    throw new Error(`${program} is not an upgradeable program`);
  return getAddressDecoder().decode(account.data.subarray(4, 36));
}

async function readProgramHashCached(
  chain: Pick<Chain, "getAccount" | "getAccountSlice">,
  program: Address,
  previous?: CachedProgram,
): Promise<CachedProgram> {
  const dataAddress = await readProgramDataAddress((a) => chain.getAccount(a), program);
  if (previous && chain.getAccountSlice && previous.dataAddress === dataAddress) {
    const header = await chain.getAccountSlice(dataAddress, 0, PROGRAMDATA_HEADER);
    if (!header || header.owner !== UPGRADEABLE_LOADER || header.data.length < 12 || header.data[0] !== 3)
      throw new Error(`${program}'s programdata account ${dataAddress} is missing or not the loader's`);
    if (readProgramDataSlot(header.data) === previous.slot) return previous;
  }
  const programData = await chain.getAccount(dataAddress);
  if (!programData || programData.owner !== UPGRADEABLE_LOADER || programData.data[0] !== 3)
    throw new Error(`${program}'s programdata account ${dataAddress} is missing or not the loader's`);
  return {
    dataAddress,
    slot: programData.data.length >= 12 ? readProgramDataSlot(programData.data) : -1n,
    hash: hashProgramData(programData.data),
  };
}

export async function readProgramHash(
  getAccount: (address: Address) => Promise<RawAccount | null>,
  program: Address,
): Promise<string> {
  const dataAddress = await readProgramDataAddress(getAccount, program);
  const programData = await getAccount(dataAddress);
  if (!programData || programData.owner !== UPGRADEABLE_LOADER || programData.data[0] !== 3)
    throw new Error(`${program}'s programdata account ${dataAddress} is missing or not the loader's`);
  return hashProgramData(programData.data);
}

const HASH_KEPT_SECS = 300;
const programHashes = new Map<string, { at: number; cached: CachedProgram }>();

export function resetProgramHashCacheForTests() {
  programHashes.clear();
}

export async function ccBuybackState(
  deps: { chain: Pick<Chain, "getAccount" | "getAccountSlice">; hashClock?: () => number },
  ccProgram: Address,
  expectedHash: string | undefined,
): Promise<{ state: "yes" } | { state: "unknown" } | { state: "no"; hash: string }> {
  if (expectedHash === undefined) return { state: "yes" };
  const now = deps.hashClock?.() ?? Date.now() / 1_000;
  const cacheKey = `${ccProgram}:${expectedHash}`;
  const previous = programHashes.get(cacheKey);
  let kept = previous;
  if (kept && !(now - kept.at >= 0 && now - kept.at <= HASH_KEPT_SECS)) kept = undefined;
  if (!kept) {
    try {
      const cached = await readProgramHashCached(deps.chain, ccProgram, previous?.cached);
      kept = { at: now, cached };
      programHashes.set(cacheKey, kept);
    } catch {
      return { state: "unknown" };
    }
  }
  return kept.cached.hash === expectedHash ? { state: "yes" } : { state: "no", hash: kept.cached.hash };
}

/**
 * Discovery checks every time, reading only the 45-byte header while the deploy slot is unchanged (an upgrade or an
 * extension writes a new slot). A failed read preserves the last decision, if any.
 */
export class ProgramHashWatch {
  private matched: boolean | undefined;
  private told: string | undefined;
  private cached: CachedProgram | undefined;

  get asTested() {
    return this.matched === true;
  }

  async check(
    chain: Pick<Chain, "getConfig" | "getAccount" | "getAccountSlice">,
    expectedHash: string,
    unreadable: (error: unknown) => void,
  ): Promise<string | undefined> {
    let found: string;
    try {
      this.cached = await readProgramHashCached(chain, (await chain.getConfig()).ccProgram, this.cached);
      found = this.cached.hash;
    } catch (error) {
      unreadable(error);
      if (this.matched !== undefined) return;
      found = "unreadable";
    }
    this.matched = found === expectedHash;
    if (this.matched) {
      this.told = undefined;
      return;
    }
    if (this.told === found) return;
    this.told = found;
    return found;
  }
}
