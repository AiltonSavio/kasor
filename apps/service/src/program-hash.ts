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

export async function readProgramHash(
  getAccount: (address: Address) => Promise<RawAccount | null>,
  program: Address,
): Promise<string> {
  const account = await getAccount(program);
  if (!account || account.owner !== UPGRADEABLE_LOADER || account.data.length < 36 || account.data[0] !== 2)
    throw new Error(`${program} is not an upgradeable program`);
  const dataAddress = getAddressDecoder().decode(account.data.subarray(4, 36));
  const programData = await getAccount(dataAddress);
  if (!programData || programData.owner !== UPGRADEABLE_LOADER || programData.data[0] !== 3)
    throw new Error(`${program}'s programdata account ${dataAddress} is missing or not the loader's`);
  return hashProgramData(programData.data);
}

const HASH_KEPT_SECS = 300;
const programHashes = new Map<string, { at: number; hash: string }>();

export function resetProgramHashCacheForTests() {
  programHashes.clear();
}

export async function ccBuybackState(
  deps: { chain: Pick<Chain, "getAccount">; hashClock?: () => number },
  ccProgram: Address,
  expectedHash: string | undefined,
): Promise<{ state: "yes" } | { state: "unknown" } | { state: "no"; hash: string }> {
  if (expectedHash === undefined) return { state: "yes" };
  const now = deps.hashClock?.() ?? Date.now() / 1_000;
  const cacheKey = `${ccProgram}:${expectedHash}`;
  let kept: { at: number; hash: string } | undefined = programHashes.get(cacheKey);
  if (kept && !(now - kept.at >= 0 && now - kept.at <= HASH_KEPT_SECS)) kept = undefined;
  if (!kept) {
    try {
      kept = { at: now, hash: await readProgramHash((a) => deps.chain.getAccount(a), ccProgram) };
      programHashes.set(cacheKey, kept);
    } catch {
      return { state: "unknown" };
    }
  }
  return kept.hash === expectedHash ? { state: "yes" } : { state: "no", hash: kept.hash };
}

/** Discovery checks every time. A failed read preserves the last decision, if any. */
export class ProgramHashWatch {
  private matched: boolean | undefined;
  private told: string | undefined;

  get asTested() {
    return this.matched === true;
  }

  async check(
    chain: Pick<Chain, "getConfig" | "getAccount">,
    expectedHash: string,
    unreadable: (error: unknown) => void,
  ): Promise<string | undefined> {
    let found: string;
    try {
      found = await readProgramHash((a) => chain.getAccount(a), (await chain.getConfig()).ccProgram);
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
