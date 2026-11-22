import { getLoanEncoder, LOAN_DISCRIMINATOR, LoanState } from "@card-margin/sdk";
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { LOAN_STATE_OFFSET, programErrorName } from "../src/chain";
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
