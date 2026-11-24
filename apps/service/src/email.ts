import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Address } from "@solana/kit";
import type { Logger } from "./log";

/** The one address a Player left at a Draw, for that Loan alone. It is deleted when the Loan closes and never logged. */
export interface EmailRecord {
  email: string;
  player: Address;
  card: Address;
  loanNumber: bigint;
  /** Unix seconds at which the single message was sent; its presence is how a restart knows not to send another. */
  notifiedAt?: number;
}

export interface EmailStore {
  put(record: EmailRecord): Promise<void>;
  get(card: Address, loanNumber: bigint): Promise<EmailRecord | null>;
  markNotified(card: Address, loanNumber: bigint, at: number): Promise<void>;
  delete(card: Address, loanNumber: bigint): Promise<void>;
  list(): Promise<EmailRecord[]>;
}

export interface Mailer {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
}

/** An ordinary address: one `@`, a dotted domain, no spaces or control characters, at most 254 characters. */
export function isEmail(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 254) return false;
  return /^[^\s@\\]+@[^\s@\\.]+(\.[^\s@\\.]+)+$/.test(value);
}

const keyOf = (card: Address, loanNumber: bigint) => `${card}-${loanNumber}`;

export function memoryEmailStore(): EmailStore {
  const records = new Map<string, EmailRecord>();
  return {
    async put(record) {
      records.set(keyOf(record.card, record.loanNumber), { ...record });
    },
    async get(card, loanNumber) {
      const found = records.get(keyOf(card, loanNumber));
      return found ? { ...found } : null;
    },
    async markNotified(card, loanNumber, at) {
      const found = records.get(keyOf(card, loanNumber));
      if (found) found.notifiedAt = at;
    },
    async delete(card, loanNumber) {
      records.delete(keyOf(card, loanNumber));
    },
    async list() {
      return [...records.values()].map((r) => ({ ...r }));
    },
  };
}

interface StoredRecord {
  email: string;
  player: string;
  card: string;
  loanNumber: string;
  notifiedAt?: number;
}

/**
 * One private file per Loan in `directory` (mode 600), so the Attestor and the Bot, which are separate processes, never
 * overwrite each other's records. Each write goes to a temporary file and is renamed into place.
 */
export function fileEmailStore(directory: string): EmailStore {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const fileOf = (card: Address, loanNumber: bigint) => join(directory, `${keyOf(card, loanNumber)}.json`);
  const read = (path: string): EmailRecord | null => {
    try {
      const stored = JSON.parse(readFileSync(path, "utf8")) as StoredRecord;
      if (typeof stored.email !== "string" || typeof stored.card !== "string") return null;
      return {
        email: stored.email,
        player: stored.player as Address,
        card: stored.card as Address,
        loanNumber: BigInt(stored.loanNumber),
        ...(typeof stored.notifiedAt === "number" ? { notifiedAt: stored.notifiedAt } : {}),
      };
    } catch {
      return null;
    }
  };
  const write = (record: EmailRecord) => {
    const stored: StoredRecord = {
      email: record.email,
      player: record.player,
      card: record.card,
      loanNumber: record.loanNumber.toString(),
      ...(record.notifiedAt !== undefined ? { notifiedAt: record.notifiedAt } : {}),
    };
    const path = fileOf(record.card, record.loanNumber);
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(stored), { mode: 0o600 });
    renameSync(temporary, path);
  };
  return {
    async put(record) {
      write(record);
    },
    async get(card, loanNumber) {
      return read(fileOf(card, loanNumber));
    },
    async markNotified(card, loanNumber, at) {
      const found = read(fileOf(card, loanNumber));
      if (found) write({ ...found, notifiedAt: at });
    },
    async delete(card, loanNumber) {
      rmSync(fileOf(card, loanNumber), { force: true });
    },
    async list() {
      return readdirSync(directory)
        .filter((name) => name.endsWith(".json"))
        .flatMap((name) => {
          const record = read(join(directory, name));
          return record ? [record] : [];
        });
    },
  };
}

/**
 * Stands in for a mail vendor: it logs that a message would be sent and nothing else. The address, the subject and the
 * text are not logged.
 */
export function loggingMailer(logger: Logger): Mailer {
  return {
    async send() {
      logger.info("email-would-send", { mailer: "logging" });
    },
  };
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** The single message sent when a Settle that was due has not confirmed. */
export function dueSettleMessage(input: { owedUsdc: string; forfeitDate: Date; card: string }): {
  subject: string;
  text: string;
} {
  const date = `${input.forfeitDate.getUTCDate()} ${MONTHS[input.forfeitDate.getUTCMonth()]} ${input.forfeitDate.getUTCFullYear()}`;
  return {
    subject: "Card Margin: your Card has not been sold back yet",
    text: [
      `Your Loan against ${input.card} has not been repaid, and our automatic sale back to Collector Crypt has not gone through.`,
      "",
      `You owe $${input.owedUsdc}.`,
      "",
      `If it is still unpaid on ${date} (UTC), the Card becomes ours, the debt is cleared and you receive nothing above it.`,
      "",
      "Until then you can do either of two things in the app:",
      `1. Repay $${input.owedUsdc} and get your Card back.`,
      "2. Give up the Card yourself: it is sold back to Collector Crypt when they buy it back, and you keep what is left above the debt.",
      "",
      "You left this address for this Loan only. We delete it when the Loan closes and use it for nothing else.",
    ].join("\n"),
  };
}
