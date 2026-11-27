import { getLoanEncoder, LoanState } from "@card-margin/sdk";
import { address, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { decodeLoanAccount, loanAction, PLAYER_OFFSET } from "../src/lib/loans";

const player = address("2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow");
const card = address("9QDAc9bM9n2BuPgTakaE9yTXQZ1Tmkicnfck2MsxUEWu");
const pool = address("HWHWmyw9qKAisv7W4cjo5wpakoWVA8Nj42WWyjHS3Jyv");

function encode(state: LoanState, standard = 0) {
  return getLoanEncoder().encode({
    version: 1,
    bump: 254,
    custodyBump: 253,
    state,
    standard,
    loanNumber: 7n,
    pool,
    player,
    card,
    principal: state === LoanState.Drawn ? 30_000_000n : 0n,
    fee: state === LoanState.Drawn ? 300_000n : 0n,
    floor: state === LoanState.Drawn ? 51_000_000n : 0n,
    windowEnd: 1_797_944_794n,
    deadline: state === LoanState.Drawn ? 1_795_353_703n : 0n,
    depositedAt: 1_795_352_000n,
    drawnAt: state === LoanState.Drawn ? 1_795_352_803n : 0n,
    recoveryAt: 1_797_941_194n,
  });
}

describe("Loan accounts", () => {
  it("keeps the Player's address at the offset the memcmp filter uses", () => {
    const data = new Uint8Array(encode(LoanState.Deposited));
    const at = Number(PLAYER_OFFSET);
    expect(Array.from(data.slice(at, at + 32))).toEqual(Array.from(getAddressEncoder().encode(player)));
  });

  it("reads a Deposited Loan: nothing drawn", () => {
    const loan = decodeLoanAccount(card, new Uint8Array(encode(LoanState.Deposited)));
    expect(loan.state).toBe("deposited");
    expect(loan.principal).toBe(0n);
    expect(loan.player).toBe(player);
    expect(loan.card).toBe(card);
  });

  it("reads a Drawn Loan with its principal, fee, Floor and Deadline", () => {
    const loan = decodeLoanAccount(card, new Uint8Array(encode(LoanState.Drawn)));
    expect(loan).toMatchObject({
      state: "drawn",
      principal: 30_000_000n,
      fee: 300_000n,
      floor: 51_000_000n,
      deadline: 1_795_353_703n,
      drawnAt: 1_795_352_803n,
      recoveryAt: 1_797_941_194n,
    });
  });
});

describe("loanAction: what a reload offers", () => {
  it("a Deposited Loan offers to continue or return the Card; a Drawn Loan opens its screen", () => {
    expect(loanAction(decodeLoanAccount(card, new Uint8Array(encode(LoanState.Deposited))))).toBe(
      "continue-or-return",
    );
    expect(loanAction(decodeLoanAccount(card, new Uint8Array(encode(LoanState.Drawn))))).toBe("view");
  });

  it("carries the Card's standard: 0 is Core, 1 is a pNFT, anything else is one the app has no way to handle", () => {
    expect(decodeLoanAccount(card, new Uint8Array(encode(LoanState.Drawn, 0))).standard).toBe("core");
    expect(decodeLoanAccount(card, new Uint8Array(encode(LoanState.Drawn, 1))).standard).toBe("pnft");
    expect(decodeLoanAccount(card, new Uint8Array(encode(LoanState.Drawn, 9))).standard).toBe("unsupported");
  });
});
