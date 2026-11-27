import { createHash } from "node:crypto";
import { type Address, address, getAddressDecoder } from "@solana/kit";
import type { RawAccount } from "./chain";

export const UPGRADEABLE_LOADER = address("BPFLoaderUpgradeab1e11111111111111111111111");
/** The programdata account starts with its state (4 bytes), the slot (8) and the upgrade authority (1 + 32). */
const PROGRAMDATA_HEADER = 45;

/** The SHA-256 of a programdata account's program, without the header and without the zero padding an extension adds. */
export function hashProgramData(data: Uint8Array): string {
  let end = data.length;
  while (end > PROGRAMDATA_HEADER && data[end - 1] === 0) end--;
  return createHash("sha256").update(data.subarray(PROGRAMDATA_HEADER, end)).digest("hex");
}

/** The hash of an upgradeable program as it is deployed now. Throws when the accounts are not an upgradeable program's. */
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
