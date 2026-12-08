import { describe, expect, it } from "vitest";
import { KASOR_PROGRAM_ADDRESS } from "../src/generated";
import { kasorEventData } from "../src/programLogs";

const OTHER = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const KASOR = KASOR_PROGRAM_ADDRESS;
const data = (bytes: number[]) => `Program data: ${Buffer.from(bytes).toString("base64")}`;

describe("the events Kasor logged in a transaction", () => {
  it("are the data lines Kasor logged itself, before and after the programs it calls", () => {
    const logs = [
      `Program ${KASOR} invoke [1]`,
      data([1]),
      `Program ${OTHER} invoke [2]`,
      "Program log: Instruction: Transfer",
      `Program ${OTHER} consumed 4645 of 180000 compute units`,
      `Program ${OTHER} success`,
      data([2]),
      `Program ${KASOR} consumed 60000 of 200000 compute units`,
      `Program ${KASOR} success`,
    ];
    expect(kasorEventData(logs)).toEqual([new Uint8Array([1]), new Uint8Array([2])]);
  });

  it("leave out what another program logs, even a Kasor event's bytes, and lines outside any program", () => {
    const logs = [
      data([9]),
      `Program ${OTHER} invoke [1]`,
      data([3]),
      `Program ${OTHER} success`,
      `Program ${OTHER} invoke [1]`,
      `Program ${KASOR} invoke [2]`,
      data([4]),
      `Program ${KASOR} success`,
      data([5]),
      `Program ${OTHER} success`,
    ];
    expect(kasorEventData(logs)).toEqual([new Uint8Array([4])]);
  });

  it("leave out a data line that is not base64, and what follows a Kasor call that failed", () => {
    const logs = [
      `Program ${KASOR} invoke [1]`,
      "Program data: !!",
      `Program ${KASOR} failed: custom program error: 0x1`,
      data([6]),
    ];
    expect(kasorEventData(logs)).toEqual([]);
  });
});
