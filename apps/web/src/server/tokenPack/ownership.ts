import {
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  isAddress,
  isOffCurveAddress,
} from "@solana/kit";
import type { Network } from "@/lib/config";
import type { Rpc } from "../tokenVerdicts";

const metadata = address("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const pump = address("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
const system = "11111111111111111111111111111111";
const classic = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const extended = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const bytes = (key: string) => Buffer.from(getAddressEncoder().encode(address(key)));
type Account = { owner: string; executable: boolean; data: [string, string] } | null;
function read(a: Account, program: string) {
  return a?.owner === program && !a.executable && a.data[1] === "base64"
    ? Buffer.from(a.data[0], "base64")
    : Buffer.alloc(0);
}
function updateAuthority(data: Buffer, owner: Buffer, mint: Buffer) {
  if (data[165] !== 1) return false;
  for (let i = 166; i + 4 <= data.length; ) {
    const type = data.readUInt16LE(i),
      size = data.readUInt16LE(i + 2);
    i += 4;
    if (!type || i + size > data.length) return false;
    if (type === 19)
      return (
        size >= 80 && data.subarray(i, i + 32).equals(owner) && data.subarray(i + 32, i + 64).equals(mint)
      );
    i += size;
  }
  return false;
}
const cache = new Map<string, { expires: number; allowed: boolean }>();
export async function ownsToken(
  network: Network,
  rpc: Rpc | undefined,
  wallet: string,
  mint: string,
  entry = false,
): Promise<boolean> {
  if (!isAddress(wallet) || !isAddress(mint)) return false;
  if (network === "devnet") return true;
  if (
    wallet === system ||
    wallet === "1nc1nerator11111111111111111111111111111111" ||
    isOffCurveAddress(wallet)
  )
    return false;
  if (!rpc) throw Error("Ownership unavailable");
  const key = `${wallet}:${mint}`,
    hit = entry && cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.allowed;
  const m = bytes(mint),
    w = bytes(wallet);
  const [[meta], [curve]] = await Promise.all([
    getProgramDerivedAddress({ programAddress: metadata, seeds: ["metadata", bytes(metadata), m] }),
    getProgramDerivedAddress({ programAddress: pump, seeds: ["bonding-curve", m] }),
  ]);
  const { value } = (await rpc("getMultipleAccounts", [
    [wallet, mint, meta, curve],
    { commitment: "confirmed", encoding: "base64" },
  ])) as { value: Account[] };
  if (value.length !== 4) throw Error("Incomplete ownership read");
  const [signer, token, record, bond] = value;
  const isClassic = token?.owner === classic;
  const data = read(token, isClassic ? classic : extended);
  const md = read(record, metadata),
    bc = read(bond, pump);
  // pump-public-docs/idl/pump.json: discriminator, five u64 reserves/supply, complete, creator.
  const creator =
    bc.subarray(0, 8).equals(Buffer.of(23, 183, 248, 55, 96, 216, 172, 96)) &&
    bc[48] <= 1 &&
    bc.subarray(49, 81).equals(w);
  const authority = isClassic
    ? md[0] === 4 && md.subarray(1, 33).equals(w) && md.subarray(33, 65).equals(m)
    : updateAuthority(data, w, m);
  const allowed =
    (!signer || (signer.owner === system && !signer.executable)) &&
    data[45] === 1 &&
    (data.length === 82 || (!isClassic && data[165] === 1)) &&
    (authority || creator);
  if (entry) {
    if (cache.size >= 4096) cache.clear();
    cache.set(key, { expires: Date.now() + 60000, allowed });
  }
  return allowed;
}
