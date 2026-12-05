import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { borrowWords } from "../src/components/borrowWords";
import { ripWords } from "../src/lib/rip3d/words";
import { WAIT_STEPS } from "../src/lib/wait";
import { files, SRC_ROOT, withoutComments } from "./helpers/source-words";

function waitLines(): { file: string; text: string }[] {
  const out: string[] = [];
  const choices = [
    { kind: "pm", principal: 15_610_000n, minDeadline: 0n, pm: { side: "yes" } },
    { kind: "perps", principal: 15_610_000n, minDeadline: 0n, market: "SOL", side: "long", leverage: 3 },
  ] as never[];
  for (const choice of choices) {
    const about = { choice, owed: 15_760_000n };
    for (const walletName of ["Phantom", "Demo wallet"]) {
      const ctx = { walletName, now: 0 };
      for (const step of WAIT_STEPS) {
        for (const wallet of [false, true]) {
          const w = borrowWords({ at: "running", about, step, wallet }, ctx);
          out.push(w.line, ...(w.hint ? [w.hint] : []));
        }
      }
      out.push(borrowWords({ at: "done", about, result: {} }, ctx).line);
      const failed = borrowWords(
        {
          at: "stopped",
          about,
          step: "place",
          borrowed: true,
          held: false,
          why: "failed",
          message: "",
          again: false,
        },
        ctx,
      );
      out.push(failed.line, failed.hint ?? "");
    }
  }
  return out.filter(Boolean).map((text) => ({ file: "src/components/borrowWords.ts", text }));
}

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
