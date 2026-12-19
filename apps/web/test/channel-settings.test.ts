import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { botSettings } from "../src/server/channels/settings";

const TELEGRAM = `123456789:${"T".repeat(35)}`;
const DISCORD = `${"M".repeat(26)}.Gabcde.${"x".repeat(38)}`;

let dir: string;
let file: string;
let off: string;
let clock = 1_000;
const write = (text: string) => {
  writeFileSync(file, text);
  clock += 10;
  utimesSync(file, clock, clock);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bots-"));
  file = join(dir, "bots.env");
  off = join(dir, "bots.off");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the bots' settings on the origin", () => {
  it("runs a bot only when its switch says on and its token is there", () => {
    write(`TELEGRAM_BOT=on\nTELEGRAM_BOT_TOKEN=${TELEGRAM}\nDISCORD_BOT=off\nDISCORD_BOT_TOKEN=${DISCORD}\n`);
    const settings = botSettings({ file, off });
    expect(settings.token("telegram")).toBe(TELEGRAM);
    expect(settings.token("discord")).toBeUndefined();
    write("DISCORD_BOT=on\n");
    expect(settings.token("discord")).toBeUndefined();
  });

  it("is off with no file, an unreadable file, or no place given (a trial or held server)", () => {
    expect(botSettings({ file, off }).token("telegram")).toBeUndefined();
    expect(botSettings({}).token("telegram")).toBeUndefined();
    write(`TELEGRAM_BOT=on\nTELEGRAM_BOT_TOKEN=${TELEGRAM}\n`);
    expect(botSettings({ off }).token("telegram")).toBeUndefined();
  });

  it("reads a changed file again without a restart", () => {
    write(`TELEGRAM_BOT=off\nTELEGRAM_BOT_TOKEN=${TELEGRAM}\n`);
    const settings = botSettings({ file, off });
    expect(settings.token("telegram")).toBeUndefined();
    write(`TELEGRAM_BOT=on\nTELEGRAM_BOT_TOKEN=${TELEGRAM}\n`);
    expect(settings.token("telegram")).toBe(TELEGRAM);
    rmSync(file);
    expect(settings.token("telegram")).toBeUndefined();
  });

  it("turns every bot off while the operator's off file exists, and back on when it is gone", () => {
    write(`TELEGRAM_BOT=on\nTELEGRAM_BOT_TOKEN=${TELEGRAM}\nDISCORD_BOT=on\nDISCORD_BOT_TOKEN=${DISCORD}\n`);
    const settings = botSettings({ file, off });
    writeFileSync(off, "");
    expect(settings.token("telegram")).toBeUndefined();
    expect(settings.token("discord")).toBeUndefined();
    rmSync(off);
    expect(settings.token("telegram")).toBe(TELEGRAM);
    expect(settings.token("discord")).toBe(DISCORD);
  });
});
