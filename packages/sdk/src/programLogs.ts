import { getBase64Encoder } from "@solana/kit";
import { KASOR_PROGRAM_ADDRESS } from "./generated";

const INVOKE = /^Program (\S+) invoke \[\d+\]$/;
const RETURNED = /^Program (\S+) (success|failed)/;
const DATA = "Program data: ";

/**
 * The bytes of each event the Kasor program emitted, in order: the `Program data:` lines logged while Kasor itself was
 * the running program. Another program can log a line carrying a Kasor event's bytes; it is not Kasor's.
 */
export function kasorEventData(logs: readonly string[]): Uint8Array[] {
  const running: string[] = [];
  const events: Uint8Array[] = [];
  for (const line of logs) {
    const invoked = INVOKE.exec(line);
    if (invoked) {
      running.push(invoked[1]);
      continue;
    }
    if (RETURNED.test(line)) {
      running.pop();
      continue;
    }
    if (!line.startsWith(DATA) || running.at(-1) !== KASOR_PROGRAM_ADDRESS) continue;
    try {
      events.push(new Uint8Array(getBase64Encoder().encode(line.slice(DATA.length))));
    } catch {}
  }
  return events;
}
