import { readFileSync } from "node:fs";
import type { Network } from "@/lib/config";

type Scope = { origin: string; network: Network; now: () => number; authorityFile?: string };

// One trusted origin. Never retain a last-good approval across a dispute or a failed read.
export function authority(scope: Scope, mint: string, wallet: string) {
  try {
    if (!scope.authorityFile) return;
    const rows = JSON.parse(readFileSync(scope.authorityFile, "utf8"));
    if (!Array.isArray(rows)) return;
    const matches = rows.filter((row) => row.network === scope.network && row.mint === mint);
    if (matches.length !== 1) return;
    const { origin, issued, expires, decision, status, wallet: signer } = matches[0];
    const now = scope.now();
    if (
      origin !== scope.origin ||
      status !== "approved" ||
      !Number.isSafeInteger(issued) ||
      !Number.isSafeInteger(expires) ||
      issued > now ||
      expires <= now ||
      expires - issued > 86400000 ||
      typeof decision !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(decision)
    )
      return;
    return signer === wallet ? { decision, epoch: `${decision}/${issued}/${expires}` } : { denied: true };
  } catch {
    return;
  }
}
