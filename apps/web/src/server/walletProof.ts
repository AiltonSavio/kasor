import { createHash, randomBytes } from "node:crypto";
import { type Address, getPublicKeyFromAddress, type SignatureBytes, verifySignature } from "@solana/kit";
import type { Network } from "@/lib/config";

export type WalletAction = {
  wallet: Address;
  payload: string;
  action: string;
  id?: string;
  mint?: string;
  /** The address the request came from; one the site does not answer at is replaced by its first. */
  site?: string | null;
};

export function walletProof({
  origins,
  network,
  now,
}: {
  origins: string[];
  network: Network;
  now: () => number;
}) {
  const challenges = new Map<string, number>();
  const prefix = ({ wallet, payload, action, id, mint, site }: WalletAction) =>
    [
      "Kasor Token Pack v2",
      site && origins.includes(site) ? site : origins[0],
      network,
      wallet,
      action,
      id ?? "new",
      createHash("sha256").update(payload).digest("hex"),
      mint ?? "-",
      "",
    ].join("\n");

  function challenge(request: WalletAction) {
    const start = prefix(request);
    for (const [message, expires] of challenges) if (expires <= now()) challenges.delete(message);
    const expiry = now() + 120_000;
    const message = `${start}${new Date(expiry).toISOString()}\n${randomBytes(16).toString("hex")}`;
    challenges.set(message, expiry);
    return message;
  }

  async function verify(request: WalletAction, message: unknown, signature: unknown) {
    const start = prefix(request);
    if (typeof message !== "string") return;
    const expires = challenges.get(message);
    if (!expires || expires <= now() || !message.startsWith(start) || typeof signature !== "string") return;
    const key = await getPublicKeyFromAddress(request.wallet);
    const valid = await verifySignature(
      key,
      Buffer.from(signature, "base64") as unknown as SignatureBytes,
      Buffer.from(message),
    );
    // Concurrent verifications may both succeed. Only the caller that consumes the challenge may act.
    if (!valid || expires <= now() || !challenges.delete(message)) return;
    return { expired: () => expires <= now() };
  }

  return { challenge, verify };
}

export type WalletProof = ReturnType<typeof walletProof>;
