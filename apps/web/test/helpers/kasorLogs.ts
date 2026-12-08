import { KASOR_PROGRAM_ADDRESS } from "@kasor/sdk";

/** Logs as the chain writes them: `lines` logged inside one call of the Kasor program. */
export const inKasor = (lines: string[]): string[] => [
  `Program ${KASOR_PROGRAM_ADDRESS} invoke [1]`,
  ...lines,
  `Program ${KASOR_PROGRAM_ADDRESS} success`,
];
