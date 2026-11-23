import {
  getDefaultSoldEventEncoder,
  getLoanEncoder,
  getSettledEventEncoder,
  LOAN_DISCRIMINATOR,
  LoanState,
  RECLAIMED_EVENT_DISCRIMINATOR,
} from "@card-margin/sdk";
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { exitFromLogs, LOAN_STATE_OFFSET, programErrorName } from "../src/chain";
import { loanFor } from "./support";

describe("finding open Loans", () => {
  it("filters on the discriminator and on the state byte, at the offsets the Loan layout has", () => {
    const player = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
    const drawn = getLoanEncoder().encode({ ...loanFor(player, { state: LoanState.Drawn }) });
    const deposited = getLoanEncoder().encode({ ...loanFor(player, { state: LoanState.Deposited }) });
    expect(drawn[LOAN_STATE_OFFSET]).toBe(1);
    expect(deposited[LOAN_STATE_OFFSET]).toBe(0);
    expect(Array.from(drawn.slice(0, 8))).toEqual(Array.from(LOAN_DISCRIMINATOR));
  });
});

describe("naming a failed transaction's program error", () => {
  it("reads Anchor's error name from the logs", () => {
    const error = {
      context: {
        logs: [
          "Program DApmD54m... invoke [1]",
          "Program log: AnchorError thrown in programs/card_margin/src/instructions/settle.rs:112. Error Code: LoanNotDrawn. Error Number: 6038. Error Message: The Loan has not been drawn.",
        ],
      },
    };
    expect(programErrorName(error)).toBe("LoanNotDrawn");
  });

  it("falls back to the custom error code", () => {
    expect(programErrorName({ InstructionError: [2, { Custom: 6038 }] })).toBe("custom-error-6038");
    expect(programErrorName(new Error("custom program error: 0x1796"))).toBe("custom-error-6038");
  });

  it("tells Collector Crypt's refusals apart by the name in the logs", () => {
    for (const name of ["QuoteExpired", "InsufficientFloat", "WrongTreasury"]) {
      const error = {
        context: {
          logs: [`Program log: AnchorError thrown in cc_buyback. Error Code: ${name}. Error Number: 6003.`],
        },
      };
      expect(programErrorName(error)).toBe(name);
    }
  });

  it("names nothing for an error that is not the program's", () => {
    expect(programErrorName(new Error("blockhash not found"))).toBeUndefined();
  });
});

describe("reading how a Loan ended from a transaction's logs", () => {
  const who = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
  const line = (bytes: ArrayLike<number>) => `Program data: ${Buffer.from(bytes).toString("base64")}`;

  it("finds a Default Sale with its buyer and amounts", () => {
    const event = getDefaultSoldEventEncoder().encode({
      loanNumber: 5n,
      card: who,
      player: who,
      buyer: who,
      price: 40_000_000n,
      toPool: 20_200_000n,
      toPlayer: 19_800_000n,
      priorBalance: 0n,
    });
    expect(exitFromLogs("SIG", ["Program log: x", line(event)])).toEqual({
      kind: "default-sold",
      signature: "SIG",
      buyer: who,
      price: 40_000_000n,
      toPool: 20_200_000n,
      toPlayer: 19_800_000n,
    });
  });

  it("finds a Settle and a Reclaim, and nothing in logs without an exit event", () => {
    const settled = getSettledEventEncoder().encode({
      loanNumber: 5n,
      card: who,
      player: who,
      caller: who,
      price: 31_450_000n,
      toPool: 20_200_000n,
      toPlayer: 11_250_000n,
      priorBalance: 0n,
      toClaim: true,
    });
    expect(exitFromLogs("S", [line(settled)])).toMatchObject({
      kind: "settled",
      caller: who,
      price: 31_450_000n,
    });
    expect(exitFromLogs("R", [line(Uint8Array.from(RECLAIMED_EVENT_DISCRIMINATOR))])).toEqual({
      kind: "reclaimed",
      signature: "R",
    });
    expect(exitFromLogs("N", ["Program log: nothing", "Program data: AAAA"])).toBeNull();
  });
});
