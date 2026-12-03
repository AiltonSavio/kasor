import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Address } from "@solana/kit";

export interface PendingSettle {
  signature: string;
  lastValidBlockHeight: bigint;
}

export interface SettleStateStore {
  get(card: Address, loanNumber: bigint): Promise<PendingSettle | null>;
  put(card: Address, loanNumber: bigint, pending: PendingSettle): Promise<void>;
  delete(card: Address, loanNumber: bigint): Promise<void>;
}

const keyOf = (card: Address, loanNumber: bigint) => `${card}-${loanNumber}`;

export function memorySettleState(): SettleStateStore {
  const entries = new Map<string, PendingSettle>();
  return {
    async get(card, loanNumber) {
      const found = entries.get(keyOf(card, loanNumber));
      return found ? { ...found } : null;
    },
    async put(card, loanNumber, pending) {
      entries.set(keyOf(card, loanNumber), { ...pending });
    },
    async delete(card, loanNumber) {
      entries.delete(keyOf(card, loanNumber));
    },
  };
}

export function fileSettleState(directory: string): SettleStateStore {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const fileOf = (card: Address, loanNumber: bigint) => join(directory, `${keyOf(card, loanNumber)}.json`);
  return {
    async get(card, loanNumber) {
      const path = fileOf(card, loanNumber);
      let text: string;
      try {
        text = readFileSync(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw new Error(`the settle state of ${keyOf(card, loanNumber)} cannot be read`);
      }
      try {
        const parsed = JSON.parse(text) as { signature: string; lastValidBlockHeight: string };
        return { signature: parsed.signature, lastValidBlockHeight: BigInt(parsed.lastValidBlockHeight) };
      } catch {
        throw new Error(`the settle state of ${keyOf(card, loanNumber)} cannot be parsed`);
      }
    },
    async put(card, loanNumber, pending) {
      const path = fileOf(card, loanNumber);
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(
        temporary,
        JSON.stringify({
          signature: pending.signature,
          lastValidBlockHeight: pending.lastValidBlockHeight.toString(),
        }),
        { mode: 0o600 },
      );
      renameSync(temporary, path);
    },
    async delete(card, loanNumber) {
      rmSync(fileOf(card, loanNumber), { force: true });
    },
  };
}
