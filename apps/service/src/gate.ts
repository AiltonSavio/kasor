import type { Address } from "@solana/kit";
import { type EmailStore, fileEmailStore } from "./email";
import { type AttestorGate, loadAttestorGate } from "./env";

/**
 * The gates an Attestor must decide about, in the form `attestDraw` takes. Every field is required there, so a
 * caller cannot leave one out and have the check switched off by silence.
 */
export interface GateDeps {
  allowedPlayers: readonly Address[] | "everyone";
  allowance: { treasury: Address } | "off";
  emails: EmailStore | "off";
  /** Programmable NFTs: `off`, or the reviewed revision of the Foundation rule set. */
  pnft: { reviewedRuleSetRevision: number; ccBuybackHash?: string } | "off";
  /** Legacy Token Metadata NFTs (`LEGACY_NFT_ENABLED`): `off`, or on with the `cc_buyback` hash the legacy Settle was tested against. */
  legacy: { ccBuybackHash?: string } | "off";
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
  };
}

/** The gates from the environment (`ALLOWED_PLAYERS`, `CC_ALLOWANCE_CHECK`, `CC_TREASURY_ACCOUNT`, `EMAIL_STORE_DIR`, `PNFT_REVIEWED_RULE_SET_REVISION`, `LEGACY_NFT_ENABLED`). Throws `ConfigError`. */
export function attestorGateFromEnv(env: Record<string, string | undefined>): GateDeps {
  return gateDepsFrom(loadAttestorGate(env));
}

/** What the start log says about the gates: who may borrow, whether the allowance is read, whether email is kept. */
export function describeGate(gate: GateDeps) {
  return {
    allowedPlayers: gate.allowedPlayers === "everyone" ? "everyone" : `list of ${gate.allowedPlayers.length}`,
    allowanceCheck: gate.allowance === "off" ? "off" : gate.allowance.treasury,
    email: gate.emails === "off" ? "off" : "kept",
    pnft: gate.pnft === "off" ? "off" : `rule set revision ${gate.pnft.reviewedRuleSetRevision} reviewed`,
    legacy: gate.legacy === "off" ? "off" : "on",
  };
}
