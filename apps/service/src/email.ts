import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Address } from "@solana/kit";
import type { Logger } from "./log";

export interface EmailRecord {
  email: string;
  player: Address;
  card: Address;
  loanNumber: bigint;
  attestorSignature: string;
  createdAt: number;
  state: "pending" | "active";
  sendingAt?: number;
  notifiedAt?: number;
  loggedAt?: number;
}

export interface EmailStore {
  put(record: EmailRecord): Promise<"kept" | "conflict">;
  list(): Promise<EmailRecord[]>;
  get(card: Address, loanNumber: bigint): Promise<EmailRecord | null>;
  activate(card: Address, loanNumber: bigint, attestorSignature: string): Promise<void>;
  update(record: EmailRecord): Promise<void>;
  delete(record: EmailRecord): Promise<void>;
  deleteLoan(card: Address, loanNumber: bigint): Promise<void>;
}

export interface Mailer {
  readonly name: string;
  send(message: { to: string; subject: string; text: string }): Promise<{ delivered: boolean }>;
}

export function isEmail(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 254) return false;
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(value) && !value.includes("..");
}

const sameKey = (a: EmailRecord, b: EmailRecord) =>
  a.card === b.card && a.loanNumber === b.loanNumber && a.attestorSignature === b.attestorSignature;

export function memoryEmailStore(): EmailStore {
  let records: EmailRecord[] = [];
  const copy = (r: EmailRecord): EmailRecord => ({ ...r });
  return {
    async put(record) {
      const same = records.find((r) => sameKey(r, record));
      if (same && same.email !== record.email) {
        records = records.filter((r) => !sameKey(r, record));
        return "conflict";
      }
      records = [...records.filter((r) => !sameKey(r, record)), copy(record)];
      return "kept";
    },
    async list() {
      return records.map(copy);
    },
    async get(card, loanNumber) {
      const found = records.find(
        (r) => r.card === card && r.loanNumber === loanNumber && r.state === "active",
      );
      return found ? copy(found) : null;
    },
    async activate(card, loanNumber, attestorSignature) {
      const target = records.find(
        (r) => r.card === card && r.loanNumber === loanNumber && r.attestorSignature === attestorSignature,
      );
      if (!target) return;
      target.state = "active";
      records = records.filter(
        (r) => !(r.card === card && r.loanNumber === loanNumber && r.attestorSignature !== attestorSignature),
      );
    },
    async update(record) {
      records = records.map((r) => (sameKey(r, record) ? copy(record) : r));
    },
    async delete(record) {
      records = records.filter((r) => !sameKey(r, record));
    },
    async deleteLoan(card, loanNumber) {
      records = records.filter((r) => !(r.card === card && r.loanNumber === loanNumber));
    },
  };
}

interface StoredRecord {
  email: string;
  player: string;
  card: string;
  loanNumber: string;
  attestorSignature: string;
  createdAt: number;
  state: "pending" | "active";
  sendingAt?: number;
  notifiedAt?: number;
  loggedAt?: number;
}

const TEMPORARY_FILE_MAX_AGE_MS = 60_000;

export function fileEmailStore(directory: string): EmailStore {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const fileOf = (r: Pick<EmailRecord, "card" | "loanNumber" | "attestorSignature">) => {
    if (!/^[A-Za-z0-9]{16,128}$/.test(r.attestorSignature))
      throw new Error("the Attestor's signature is not a plain string");
    return join(directory, `${r.card}-${r.loanNumber}-${r.attestorSignature.slice(0, 24)}.json`);
  };
  const parse = (path: string): EmailRecord => {
    let stored: StoredRecord;
    try {
      stored = JSON.parse(readFileSync(path, "utf8")) as StoredRecord;
    } catch (error) {
      const name = path.slice(directory.length + 1);
      throw new Error(
        `the email store cannot read ${name}: ${(error as NodeJS.ErrnoException).code ?? "unreadable"}`,
      );
    }
    return {
      email: stored.email,
      player: stored.player as Address,
      card: stored.card as Address,
      loanNumber: BigInt(stored.loanNumber),
      attestorSignature: stored.attestorSignature,
      createdAt: stored.createdAt,
      state: stored.state,
      ...(stored.sendingAt !== undefined ? { sendingAt: stored.sendingAt } : {}),
      ...(stored.notifiedAt !== undefined ? { notifiedAt: stored.notifiedAt } : {}),
      ...(stored.loggedAt !== undefined ? { loggedAt: stored.loggedAt } : {}),
    };
  };
  const write = (record: EmailRecord) => {
    const stored: StoredRecord = {
      ...record,
      player: record.player,
      card: record.card,
      loanNumber: record.loanNumber.toString(),
    };
    const path = fileOf(record);
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(stored), { mode: 0o600 });
    renameSync(temporary, path);
  };
  const list = async (): Promise<EmailRecord[]> => {
    const records: EmailRecord[] = [];
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      if (name.endsWith(".tmp")) {
        if (Date.now() - statSync(path).mtimeMs > TEMPORARY_FILE_MAX_AGE_MS) rmSync(path, { force: true });
        continue;
      }
      if (name.endsWith(".json")) records.push(parse(path));
    }
    return records;
  };
  return {
    async put(record) {
      const path = fileOf(record);
      if (existsSync(path)) {
        const same = parse(path);
        if (same.email !== record.email) {
          rmSync(path, { force: true });
          return "conflict";
        }
      }
      write({ ...record, state: "pending" });
      return "kept";
    },
    list,
    async get(card, loanNumber) {
      const found = (await list()).find(
        (r) => r.card === card && r.loanNumber === loanNumber && r.state === "active",
      );
      return found ?? null;
    },
    async activate(card, loanNumber, attestorSignature) {
      const records = (await list()).filter((r) => r.card === card && r.loanNumber === loanNumber);
      const target = records.find((r) => r.attestorSignature === attestorSignature);
      if (!target) return;
      write({ ...target, state: "active" });
      for (const other of records) if (other !== target) rmSync(fileOf(other), { force: true });
    },
    async update(record) {
      write(record);
    },
    async delete(record) {
      rmSync(fileOf(record), { force: true });
    },
    async deleteLoan(card, loanNumber) {
      for (const r of await list())
        if (r.card === card && r.loanNumber === loanNumber) rmSync(fileOf(r), { force: true });
    },
  };
}

export function checkStoreAgreement(
  directory: string,
  role: "attestor" | "bot",
): { peerSeen: boolean; peerOtherUser: boolean } {
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    accessSync(directory, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch {
    throw new Error(`EMAIL_STORE_DIR ${directory} is not readable and writable by this process`);
  }
  writeFileSync(join(directory, `.role-${role}`), JSON.stringify({ pid: process.pid, at: Date.now() }), {
    mode: 0o600,
  });
  const peer = join(directory, `.role-${role === "bot" ? "attestor" : "bot"}`);
  if (!existsSync(peer)) return { peerSeen: false, peerOtherUser: false };
  return { peerSeen: true, peerOtherUser: statSync(peer).uid !== process.getuid?.() };
}

export function loggingMailer(logger: Logger): Mailer {
  return {
    name: "logging (no email is sent)",
    async send() {
      logger.info("email-logged-not-sent", { mailer: "logging" });
      return { delivered: false };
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

export function dueSettleMessage(input: { owedUsdc: string; forfeitDate: Date; card: string }): {
  subject: string;
  text: string;
} {
  const date = `${input.forfeitDate.getUTCDate()} ${MONTHS[input.forfeitDate.getUTCMonth()]} ${input.forfeitDate.getUTCFullYear()}`;
  return {
    subject: "Kasor: your Card has not been sold back yet",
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
