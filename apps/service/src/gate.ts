import type { Address } from "@solana/kit";
import { type EmailStore, fileEmailStore } from "./email";
import { type AttestorGate, loadAttestorGate } from "./env";

export interface GateDeps {
  allowedPlayers: readonly Address[] | "everyone";
  allowance: { treasury: Address } | "off";
  emails: EmailStore | "off";
  pnft: { reviewedRuleSetRevision: number; ccBuybackHash?: string } | "off";
  legacy: { ccBuybackHash?: string } | "off";
  compressed: { ccBuybackHash?: string } | "off";
}

export function gateDepsFrom(gate: AttestorGate): GateDeps {
  return {
    allowedPlayers: gate.allowedPlayers,
    allowance: gate.allowanceTreasury ? { treasury: gate.allowanceTreasury } : "off",
    emails: gate.emailStoreDir ? fileEmailStore(gate.emailStoreDir) : "off",
    pnft:
      gate.pnftRuleSetRevision === undefined
        ? "off"
        : {
            reviewedRuleSetRevision: gate.pnftRuleSetRevision,
            ...(gate.ccBuybackHash === undefined ? {} : { ccBuybackHash: gate.ccBuybackHash }),
          },
    legacy: gate.legacyNft
      ? { ...(gate.ccBuybackHash === undefined ? {} : { ccBuybackHash: gate.ccBuybackHash }) }
      : "off",
    compressed: gate.compressedCards
      ? { ...(gate.ccBuybackHash === undefined ? {} : { ccBuybackHash: gate.ccBuybackHash }) }
      : "off",
  };
}

export function attestorGateFromEnv(env: Record<string, string | undefined>): GateDeps {
  return gateDepsFrom(loadAttestorGate(env));
}

export function describeGate(gate: GateDeps) {
  return {
    allowedPlayers: gate.allowedPlayers === "everyone" ? "everyone" : `list of ${gate.allowedPlayers.length}`,
    allowanceCheck: gate.allowance === "off" ? "off" : gate.allowance.treasury,
    email: gate.emails === "off" ? "off" : "kept",
    pnft: gate.pnft === "off" ? "off" : `rule set revision ${gate.pnft.reviewedRuleSetRevision} reviewed`,
    legacy: gate.legacy === "off" ? "off" : "on",
    compressed: gate.compressed === "off" ? "off" : "on",
  };
}
