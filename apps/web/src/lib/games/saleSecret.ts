import { checkoutSecrets } from "../checkout/secrets";

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (text: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

/** The checkout that sells the Card of a room's Pack `slot`. A Player's browser works it out before the Card is known. */
export const gameSaleId = async (room: string, slot: 0 | 1) => (await sha256(`${room}:${slot}`)).slice(0, 32);

/**
 * Makes the secret this device sells a room's Cards with, and answers its hash for the server. Either Pack's Card can
 * be this Player's, so it is kept for both. Nothing where the browser cannot hash: the wallet then signs to resume.
 */
export async function keepSaleSecret(room: string): Promise<string | undefined> {
  try {
    const [first, second] = await Promise.all([gameSaleId(room, 0), gameSaleId(room, 1)]);
    // The server keeps the hash of the first payment it takes, so a second try must send the same one.
    const secret = checkoutSecrets.of(first) ?? hex(crypto.getRandomValues(new Uint8Array(32)));
    checkoutSecrets.keep(first, secret);
    checkoutSecrets.keep(second, secret);
    return await sha256(secret);
  } catch {
    return undefined;
  }
}
