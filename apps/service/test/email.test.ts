import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Address, address } from "@solana/kit";
import { afterEach, describe, expect, it } from "vitest";
import { dueSettleMessage, fileEmailStore, isEmail, loggingMailer, memoryEmailStore } from "../src/email";
import { recordingLogger } from "../src/log";

const CARD = address("4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h");
const PLAYER = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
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
      "a@example.com\\nBcc: x@y.z",
    ]) {
      expect(isEmail(bad)).toBe(false);
    }
  });
});

describe.each([
  ["the memory store", () => memoryEmailStore()],
  [
    "the file store",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "cm-email-"));
      dirs.push(dir);
      return fileEmailStore(dir);
    },
  ],
])("%s", (_name, make) => {
  it("keeps a record per Loan and gives it back, with the numbers as bigint", async () => {
    const store = make();
    await store.put({ email: "ana@example.com", player: PLAYER, card: CARD, loanNumber: 7n });
    expect(await store.get(CARD, 7n)).toEqual({
      email: "ana@example.com",
      player: PLAYER,
      card: CARD,
      loanNumber: 7n,
    });
    expect(await store.get(CARD, 8n)).toBeNull();
    expect(await store.list()).toHaveLength(1);
  });

  it("marks a record as notified and keeps that", async () => {
    const store = make();
    await store.put({ email: "ana@example.com", player: PLAYER, card: CARD, loanNumber: 7n });
    await store.markNotified(CARD, 7n, 1_795_000_000);
    expect((await store.get(CARD, 7n))?.notifiedAt).toBe(1_795_000_000);
  });

  it("deletes the record and everything of it", async () => {
    const store = make();
    await store.put({ email: "ana@example.com", player: PLAYER, card: CARD, loanNumber: 7n });
    await store.delete(CARD, 7n);
    expect(await store.get(CARD, 7n)).toBeNull();
    expect(await store.list()).toEqual([]);
    await expect(store.delete(CARD, 7n)).resolves.toBeUndefined();
  });

  it("keeps the records of two Loan numbers of the same Card apart", async () => {
    const store = make();
    await store.put({ email: "ana@example.com", player: PLAYER, card: CARD, loanNumber: 4n });
    await store.put({ email: "ben@example.com", player: PLAYER, card: CARD, loanNumber: 5n });
    await store.delete(CARD, 4n);
    expect((await store.get(CARD, 5n))?.email).toBe("ben@example.com");
  });
});

describe("the file store", () => {
  it("writes one private file per Loan and leaves no file behind after a delete", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-email-"));
    dirs.push(dir);
    const store = fileEmailStore(dir);
    await store.put({ email: "ana@example.com", player: PLAYER, card: CARD, loanNumber: 7n });
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(statSync(join(dir, files[0] ?? "")).mode & 0o077).toBe(0);
    await store.delete(CARD, 7n);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("ignores a file it cannot read instead of failing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-email-"));
    dirs.push(dir);
    const store = fileEmailStore(dir);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "broken.json"), "{not json");
    expect(await store.list()).toEqual([]);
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
  it("logs that a message would be sent for a Loan, and never the address", async () => {
    const logger = recordingLogger();
    const mailer = loggingMailer(logger);
    await mailer.send({ to: "ana@example.com", subject: "S", text: "T" });
    expect(logger.records).toHaveLength(1);
    expect(logger.records[0]?.event).toBe("email-would-send");
    expect(JSON.stringify(logger.records)).not.toContain("ana@example.com");
  });
});

void (undefined as unknown as Address);
