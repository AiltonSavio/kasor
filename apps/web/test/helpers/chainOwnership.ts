import { address as addr, getAddressEncoder } from "@solana/kit";
import type { Rpc } from "@/server/tokenVerdicts";
export const bytes = (s: string) => Buffer.from(getAddressEncoder().encode(addr(s)));
export const account = (owner: string, b: Buffer) => ({
  owner,
  data: [b.toString("base64"), "base64"],
  executable: false,
});
export const classic = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  token22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  pump = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const initialized = Buffer.alloc(82);
initialized[45] = 1;
export function syntheticClassic(mint: string, owner: string) {
  return [
    account("11111111111111111111111111111111", Buffer.alloc(0)),
    account(classic, initialized),
    account(
      "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
      Buffer.concat([Buffer.of(4), bytes(owner), bytes(mint), Buffer.alloc(300)]),
    ),
    null,
    null,
  ];
}
/** The ownership read's answer: wallet, mint, metadata naming `owner`, and no pump.fun curve or fee-sharing config. */
export const chain =
  (owner: () => string): Rpc =>
  async (_, params) => ({ value: syntheticClassic((params[0] as string[])[1], owner()) });
