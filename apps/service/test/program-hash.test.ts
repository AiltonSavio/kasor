import { createHash } from "node:crypto";
import { type Address, address, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { RawAccount } from "../src/chain";
import { hashProgramData, readProgramHash, UPGRADEABLE_LOADER } from "../src/program-hash";

const PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");
const DATA = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A programdata account: the 45-byte header (state 3, slot, authority option), the program, then padding. */
function programData(elf: Uint8Array, padding = 0): Uint8Array {
  const out = new Uint8Array(45 + elf.length + padding);
  out[0] = 3;
  out.set(elf, 45);
  return out;
}
function programAccount(dataAddress: Address): RawAccount {
  const data = new Uint8Array(36);
  data[0] = 2;
  data.set(getAddressEncoder().encode(dataAddress), 4);
  return { address: PROGRAM, owner: UPGRADEABLE_LOADER, data };
}

describe("the hash of a deployed program", () => {
  const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4, 5]);

  it("is the SHA-256 of the program without its header and without the zero padding an extension adds", () => {
    expect(hashProgramData(programData(elf))).toBe(sha(elf));
    expect(hashProgramData(programData(elf, 64))).toBe(sha(elf));
    expect(hashProgramData(programData(new Uint8Array([...elf, 9])))).not.toBe(sha(elf));
  });

  it("is read through the program account's programdata address", async () => {
    const accounts = new Map<Address, RawAccount>([
      [PROGRAM, programAccount(DATA)],
      [DATA, { address: DATA, owner: UPGRADEABLE_LOADER, data: programData(elf, 10) }],
    ]);
    expect(await readProgramHash(async (a) => accounts.get(a) ?? null, PROGRAM)).toBe(sha(elf));
  });

  it("is refused for what is not an upgradeable program: missing, another owner, a programdata that is not the loader's", async () => {
    const other = address("11111111111111111111111111111111");
    const cases: Map<Address, RawAccount>[] = [
      new Map<Address, RawAccount>(),
      new Map<Address, RawAccount>([[PROGRAM, { ...programAccount(DATA), owner: other }]]),
      new Map<Address, RawAccount>([[PROGRAM, programAccount(DATA)]]),
      new Map<Address, RawAccount>([
        [PROGRAM, programAccount(DATA)],
        [DATA, { address: DATA, owner: other, data: programData(elf) }],
      ]),
    ];
    for (const accounts of cases) {
      await expect(readProgramHash(async (a) => accounts.get(a) ?? null, PROGRAM)).rejects.toThrow(
        /not an upgradeable program|programdata/,
      );
    }
  });
});
