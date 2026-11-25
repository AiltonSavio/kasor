import { createHash } from "node:crypto";
import { address, getAddressEncoder } from "@solana/kit";
import { CC_PROGRAM } from "../../../service/test/support";

const LOADER = address("BPFLoaderUpgradeab1e11111111111111111111111");
export const PROGRAM_DATA = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
export const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4]);

/** The SHA-256 the service computes for a deployed program: the program data without its header and trailing zeros. */
export const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Puts an upgradeable `cc_buyback` holding `elf` into a fake chain's accounts and returns the hash the service reads. */
export function deployCcBuyback(state: { accounts: Map<string, unknown> }, elf: Uint8Array = ELF): string {
  const program = new Uint8Array(36);
  program[0] = 2;
  program.set(getAddressEncoder().encode(PROGRAM_DATA), 4);
  const programData = new Uint8Array(45 + elf.length + 8);
  programData[0] = 3;
  programData.set(elf, 45);
  state.accounts.set(CC_PROGRAM, { address: CC_PROGRAM, owner: LOADER, data: program });
  state.accounts.set(PROGRAM_DATA, { address: PROGRAM_DATA, owner: LOADER, data: programData });
  return hashOf(elf);
}
