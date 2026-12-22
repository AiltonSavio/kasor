// Creates the key that signs for funded rooms, or for Pack Splits, in the account that will use it, and prints its address alone.
//   node new-room-key.mjs <full path of the new key file>
import { generateKeyPairSync } from "node:crypto";
import { closeSync, fsyncSync, openSync, writeSync } from "node:fs";
import { isAbsolute } from "node:path";

const file = process.argv[2];
if (!file || !isAbsolute(file)) throw new Error("Give the full path of the new key file");
const { privateKey } = generateKeyPairSync("ed25519");
const { d, x } = privateKey.export({ format: "jwk" });
const publicKey = Buffer.from(x, "base64url");
const out = openSync(file, "wx", 0o600); // fails when the file is there: a key is never replaced
writeSync(out, JSON.stringify([...Buffer.from(d, "base64url"), ...publicKey]));
fsyncSync(out);
closeSync(out);

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
let address = "";
for (let n = BigInt(`0x${publicKey.toString("hex")}`); n > 0n; n /= 58n) address = alphabet[Number(n % 58n)] + address;
for (const byte of publicKey) {
  if (byte !== 0) break;
  address = `1${address}`;
}
console.log(address);
