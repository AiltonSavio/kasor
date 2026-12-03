import { buildExit } from "@kasor/sdk";
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { exitToSign, POLICY_UNREADABLE } from "../src/lib/exitChain";
import type { OpenLoan } from "../src/lib/loans";
import { parseLookupTable, TABLE_UNREADABLE } from "../src/lib/lookupTable";
import { memoryExitChain } from "./helpers/exit-accounts";

const PLAYER = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
const LOAN: OpenLoan = {
  address: address("HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv"),
  state: "drawn",
  standard: "legacy",
  card: address("D99iUG9n5xhP35KE6mNDyfPzKXzyidT3D3q64iu4WfZx"),
  player: PLAYER,
  loanNumber: 7n,
  principal: 30_000_000n,
  fee: 300_000n,
  floor: 0n,
  windowEnd: 0n,
  deadline: 0n,
  depositedAt: 0n,
  drawnAt: 0n,
  recoveryAt: 0n,
};
const QUOTE = {
  price: "51000000",
  expiresAt: 1795364000,
  quoteId: "5",
  destinationOwner: PLAYER,
  memo: "m",
  treasury: PLAYER,
  quoteMarker: PLAYER,
  rentVault: PLAYER,
  ed25519Instruction: {
    programId: "Ed25519SigVerify111111111111111111111111111",
    data: Buffer.alloc(112).toString("base64"),
  },
};

const giveUp = (policy: Uint8Array | null) =>
  buildExit(memoryExitChain({ loan: LOAN, metadata: new Uint8Array(8), policy }), {
    kind: "settle",
    quote: QUOTE,
    card: LOAN.card,
    loanNumber: LOAN.loanNumber,
    by: PLAYER,
  });

describe("what a Player reads when something the app needs from the network is unreadable", () => {
  it("is a plain sentence when the policy account is missing", async () => {
    const built = await giveUp(null);
    expect(() => exitToSign(built)).toThrow(POLICY_UNREADABLE);
  });

  it("is a plain sentence when the policy account is not one the app can read, not the reader's own message", async () => {
    const built = await giveUp(new Uint8Array(Buffer.from("short")));
    expect(built).toMatchObject({ ok: false, detail: "not a cc_buyback policy account: wrong length" });
    expect(() => exitToSign(built)).toThrow(POLICY_UNREADABLE);
  });

  it("is a plain sentence when a lookup table is not one", () => {
    expect(() => parseLookupTable(new Uint8Array(3))).toThrow(TABLE_UNREADABLE);
  });
});
