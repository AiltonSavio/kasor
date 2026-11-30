import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ripWords } from "../src/lib/rip3d/words";
import { startWait, WAIT_STEPS, waitReduce, waitWords } from "../src/lib/wait";
import { files, SRC_ROOT, withoutComments } from "./helpers/source-words";

/** Every line the wait after Place bet or Open trade can show: each step, each kind, with and without the wallet asked. */
function waitLines(): { file: string; text: string }[] {
  const out: string[] = [];
  for (const kind of ["bet", "trade"] as const) {
    for (const walletName of ["Phantom", "Demo wallet"]) {
      const ctx = { kind, amount: "$15.61", walletName };
      for (const step of WAIT_STEPS) {
        for (const approving of [false, true]) {
          const w = waitWords(waitReduce(startWait(false), { type: "progress", step, approving }), ctx);
          out.push(w.line, ...(w.hint ? [w.hint] : []));
        }
      }
      out.push(waitWords(waitReduce(startWait(false), { type: "done" }), ctx).line);
      const failed = waitWords(
        waitReduce(startWait(false), { type: "failed", borrowed: true, message: "" }),
        ctx,
      );
      out.push(failed.line, failed.hint ?? "");
    }
  }
  return out.filter(Boolean).map((text) => ({ file: "src/lib/wait.ts", text }));
}

/** Every line the rip screen can show while the pack is paid for and opened, and its progress label. */
function ripLines(): { file: string; text: string }[] {
  const out: string[] = [];
  for (const stage of [
    "reserving",
    "paying",
    "confirming",
    "opening",
    "pricing",
    "delivered",
    undefined,
  ] as const) {
    for (const walletName of ["Phantom", "Demo wallet"]) {
      for (const action of ["tear", "preparing", "none"] as const) {
        for (const tornForMs of [null, 0, 6000]) {
          const { line, progress } = ripWords({ stage, walletName, action, tornForMs, cardReady: false });
          out.push(line ?? "", progress?.label ?? "");
        }
      }
    }
  }
  return out.filter(Boolean).map((text) => ({ file: "src/lib/rip3d/words.ts", text }));
}

// The lines shown while something is in flight say what the Player waits for and when the wallet needs them. They never name
// our plumbing: the vendors, the services, the accounts or the program's own words. This reads every in-flight string in the
// source: `onProgress(...)`, the rip's stage lines, a button's busy label and the loading lines of the Card screens.
const IN_FLIGHT = [
  /onProgress\(\s*(?:`([^`]*)`|"([^"]*)")/g,
  /(?:busy|selling|loading|\bp\.busy === "[a-z]+")[^?\n]*\?\s*(?:`([^`]*)`|"([^"]*)")/g,
  /(?:paying|opening|pricing):\s*"([^"]*)"/g,
  /aria-live="polite">\s*\{?\s*(?:"([^"]*)"|([^<{}]+?))\s*\}?\s*</g,
];

const BANNED =
  /simulated|attestor|quote|custody|pool\b|settle|transaction|instruction|collector crypt|vault|\bchain\b|solana|deposit|signing the|program|on-chain|rpc/i;

function inFlightLines(): { file: string; text: string }[] {
  return files(SRC_ROOT).flatMap((file) => {
    const source = withoutComments(readFileSync(file, "utf8"));
    return IN_FLIGHT.flatMap((pattern) =>
      [...source.matchAll(pattern)]
        .map((m) => (m.slice(1).find((g) => g !== undefined) ?? "").trim())
        .filter((text) => text !== "")
        .map((text) => ({ file: file.replace(SRC_ROOT, "src/"), text })),
    );
  });
}

describe("the lines shown while something is in flight", () => {
  const lines = [...inFlightLines(), ...waitLines(), ...ripLines()];

  it("finds the lines it is meant to check", () => {
    const texts = lines.map((l) => l.text);
    expect(texts).toContain("Opening the trade");
    expect(texts).toContain("Borrowing $15.61");
    expect(texts).toContain("Approve in your wallet");
    expect(texts).toContain("Paying for your pack");
    expect(texts).toContain("Your Card is on its way");
    expect(texts).toContain("Swipe across to tear it open, or tap");
  });

  it("never name the vendors, the services, the accounts or the program's words", () => {
    expect(lines.filter((l) => BANNED.test(l.text))).toEqual([]);
  });
});
