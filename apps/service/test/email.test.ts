import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address } from "@solana/kit";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkStoreAgreement,
  dueSettleMessage,
  type EmailRecord,
  fileEmailStore,
  isEmail,
  loggingMailer,
  memoryEmailStore,
} from "../src/email";
import { recordingLogger } from "../src/log";

const CARD = address("4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h");
const PLAYER = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "cm-email-"));
  dirs.push(dir);
  return dir;
};

const record = (overrides: Partial<EmailRecord> = {}): EmailRecord => ({
  email: "ana@example.com",
  player: PLAYER,
  card: CARD,
  loanNumber: 7n,
  attestorSignature: "SigOfTheAttestedMessageA".padEnd(64, "x"),
  createdAt: 1_795_000_000,
  state: "pending",
  ...overrides,
});

describe("what counts as an address", () => {
  it("takes an ordinary address and refuses the rest", () => {
    expect(isEmail("ana@example.com")).toBe(true);
    expect(isEmail("ana.b+card@mail.example.co")).toBe(true);
    for (const bad of [
      "",
      "ana",
      "ana@",
      "@example.com",
      "a@b",
      "a b@example.com",
      "a@@example.com",
      "a@example..com",
      `${"x".repeat(250)}@e.co`,
      "a@example.com\nBcc: x@y.z",
    ]) {
      expect(isEmail(bad)).toBe(false);
    }
  });

  it("refuses the characters a vendor could read as more than one recipient or as markup", () => {
    for (const bad of [
      "a,b@example.com",
      'a"b@example.com',
      "<a>@example.com",
      "a@exa<mple.com",
      "a;b@example.com",
      "a(b)@example.com",
      "a:b@example.com",
      "a\\b@example.com",
      "a@example.com,c@d.co",
    ]) {
      expect(isEmail(bad)).toBe(false);
    }
  });
});

describe.each([
  ["the memory store", () => memoryEmailStore()],
  ["the file store", () => fileEmailStore(tempDir())],
])("%s", (_name, make) => {
  it("keeps a pending record, which is not the Loan's address until it is activated", async () => {
    const store = make();
    await store.put(record());
    expect(await store.get(CARD, 7n)).toBeNull();
    expect(await store.list()).toHaveLength(1);
  });

  it("keeps neither when the same attested message is left with two different addresses", async () => {
    const store = make();
    expect(await store.put(record({ email: "ana@example.com" }))).toBe("kept");
    expect(await store.put(record({ email: "mallory@example.com" }))).toBe("conflict");
    expect(await store.list()).toEqual([]);
    // the same address twice is the same record
    expect(await store.put(record({ email: "ana@example.com" }))).toBe("kept");
    expect(await store.put(record({ email: "ana@example.com" }))).toBe("kept");
    expect(await store.list()).toHaveLength(1);
  });

  it("activates one record and discards every other pending record of the same Loan", async () => {
    const store = make();
    const real = record({ attestorSignature: "A".repeat(64), email: "ana@example.com" });
    const other = record({ attestorSignature: "B".repeat(64), email: "mallory@example.com" });
    await store.put(real);
    await store.put(other);
    await store.activate(CARD, 7n, real.attestorSignature);
    expect(await store.get(CARD, 7n)).toMatchObject({ email: "ana@example.com", state: "active" });
    expect((await store.list()).map((r) => r.email)).toEqual(["ana@example.com"]);
  });

  it("changes a record in place and reads the numbers back as bigint", async () => {
    const store = make();
    await store.put(record());
    await store.activate(CARD, 7n, record().attestorSignature);
    const active = await store.get(CARD, 7n);
    if (!active) throw new Error("not active");
    await store.update({ ...active, sendingAt: 1_795_000_100 });
    expect(await store.get(CARD, 7n)).toMatchObject({ loanNumber: 7n, sendingAt: 1_795_000_100 });
  });

  it("deletes everything of a Loan, and keeps another Loan number of the same Card", async () => {
    const store = make();
    await store.put(record({ loanNumber: 4n, attestorSignature: "C".repeat(64) }));
    await store.put(record({ loanNumber: 5n, attestorSignature: "D".repeat(64) }));
    await store.deleteLoan(CARD, 4n);
    expect((await store.list()).map((r) => r.loanNumber)).toEqual([5n]);
    await expect(store.deleteLoan(CARD, 4n)).resolves.toBeUndefined();
  });

  it("deletes one record by itself", async () => {
    const store = make();
    const a = record({ attestorSignature: "E".repeat(64) });
    await store.put(a);
    await store.delete(a);
    expect(await store.list()).toEqual([]);
  });
});

describe("the file store", () => {
  it("writes one private file per record and leaves none behind after a delete", async () => {
    const dir = tempDir();
    const store = fileEmailStore(dir);
    const r = record();
    await store.put(r);
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(1);
    expect(statSync(join(dir, files[0] ?? "")).mode & 0o077).toBe(0);
    await store.delete(r);
    expect(readdirSync(dir).filter((f) => f.endsWith(".json"))).toEqual([]);
  });

  it("removes a temporary file a crash left behind, once it is old", async () => {
    const dir = tempDir();
    const store = fileEmailStore(dir);
    const stale = join(dir, "x.json.123.tmp");
    writeFileSync(stale, "{}", { mode: 0o600 });
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(stale, old, old);
    const fresh = join(dir, "y.json.456.tmp");
    writeFileSync(fresh, "{}", { mode: 0o600 });
    await store.list();
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  it("does not swallow a store it cannot read: a corrupt file is an error, a missing one is not", async () => {
    const dir = tempDir();
    const store = fileEmailStore(dir);
    writeFileSync(join(dir, "broken.json"), "{not json", { mode: 0o600 });
    await expect(store.list()).rejects.toThrow(/broken\.json/);
    const empty = fileEmailStore(tempDir());
    expect(await empty.get(CARD, 9n)).toBeNull();
  });

  it("does not swallow a file it is not allowed to read", async () => {
    const dir = tempDir();
    const store = fileEmailStore(dir);
    await store.put(record());
    await store.activate(CARD, 7n, record().attestorSignature);
    const file = readdirSync(dir).find((f) => f.endsWith(".json")) ?? "";
    chmodSync(join(dir, file), 0o000);
    if (process.getuid?.() !== 0) await expect(store.get(CARD, 7n)).rejects.toThrow();
  });
});

describe("a store the Attestor and the Bot must agree on", () => {
  it("each writes its own marker and learns whether the other has started", () => {
    const dir = tempDir();
    expect(checkStoreAgreement(dir, "attestor")).toEqual({ peerSeen: false, peerOtherUser: false });
    expect(checkStoreAgreement(dir, "bot")).toEqual({ peerSeen: true, peerOtherUser: false });
    expect(checkStoreAgreement(dir, "attestor")).toEqual({ peerSeen: true, peerOtherUser: false });
  });

  it("refuses a directory this process cannot write", () => {
    if (process.getuid?.() === 0) return;
    const dir = tempDir();
    chmodSync(dir, 0o500);
    expect(() => checkStoreAgreement(dir, "bot")).toThrow(/EMAIL_STORE_DIR/);
    chmodSync(dir, 0o700);
  });
});

describe("the message", () => {
  const input = {
    owedUsdc: "30.30",
    forfeitDate: new Date(Date.UTC(2026, 11, 4, 13, 6, 34)),
    card: "2025 #014 Monkey D. Luffy PSA 10",
  };

  it("says what is owed, the date the Card becomes ours and the two things the Player can do", () => {
    const message = dueSettleMessage(input);
    expect(message.subject).toMatch(/Card Margin/);
    expect(message.text).toContain("$30.30");
    expect(message.text).toContain("4 December 2026");
    expect(message.text).toMatch(/repay/i);
    expect(message.text).toMatch(/give up the Card/i);
    expect(message.text).toMatch(/nothing above/i);
  });
});

describe("the logging mailer", () => {
  it("logs that a message was not sent, never the address, and says it delivered nothing", async () => {
    const logger = recordingLogger();
    const mailer = loggingMailer(logger);
    expect(mailer.name).toMatch(/logging/);
    const result = await mailer.send({ to: "ana@example.com", subject: "S", text: "T" });
    expect(result).toEqual({ delivered: false });
    expect(logger.records).toHaveLength(1);
    expect(logger.records[0]?.event).toBe("email-logged-not-sent");
    expect(JSON.stringify(logger.records)).not.toContain("ana@example.com");
  });
});
