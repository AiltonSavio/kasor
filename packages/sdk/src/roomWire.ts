import {
  fixCodecSize,
  getAddressCodec,
  getBytesCodec,
  getStructCodec,
  getU64Codec,
  type ReadonlyUint8Array,
} from "@solana/kit";
export const bytes32 = fixCodecSize(getBytesCodec(), 32);
export const seatCodec = getStructCodec([
  ["player", getAddressCodec()],
  ["mint", getAddressCodec()],
]);
export const packCodec = getStructCodec([
  ["code", bytes32],
  ["price", getU64Codec()],
]);
// A Pack's code is written one way only: visible ASCII first, then zeros to the end (the program's rule).
const CODE = /^[\x21-\x7e]{1,32}$/;
export const packCode = (code: string): Uint8Array => {
  if (!CODE.test(code)) throw new Error(`a Pack's code is 1 to 32 visible ASCII characters: ${code}`);
  const padded = new Uint8Array(32);
  padded.set(new TextEncoder().encode(code));
  return padded;
};
export const codeText = (code: ReadonlyUint8Array): string => {
  const end = code.indexOf(0);
  const text = new TextDecoder().decode(code.subarray(0, end < 0 ? 32 : end));
  if (!CODE.test(text) || code.subarray(text.length).some((byte) => byte !== 0)) {
    throw new Error("a Pack's code on the account is not written the one way the program allows");
  }
  return text;
};
