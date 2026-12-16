// Shared by the server's claim rule and the entry screen (docs/adr/0021).

/** The memo a Squads v4 vault executes to name the wallet that manages `mint`'s page. */
export const delegationMemo = (mint: string, delegate: string) => `kasor:claim:v1:${mint}:${delegate}`;

/** What a wallet hands Kasor once its token's Squads vault has executed the memo naming it. */
export type SquadsProof = { multisig: string; signature: string };

/** Why a wallet may not manage a token's page, in the words the entry screen shows. */
export type AccessRefusal = {
  reason:
    | "not-a-token"
    | "not-a-wallet"
    | "no-controller"
    | "holder-rewards"
    | "not-controller"
    | "multisig"
    /** A Squads memo the server could not accept, and why. */
    | "bad-proof"
    | "not-the-vault"
    | "not-squads"
    | "not-finalized"
    | "transaction-failed"
    | "no-memo"
    | "older-memo"
    | "same-slot";
  words: string;
  /** The Squads vault that may name a wallet. */
  vault?: string;
};
