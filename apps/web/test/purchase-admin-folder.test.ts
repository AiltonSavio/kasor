// Ticket 61: the operator cannot open the purchase file (the server owns it), so commands arrive as files in a folder.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyCommandFiles } from "@/server/purchases/adminFolder";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "admin-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the operator's command folder", () => {
  it("applies each command file, writes its result beside it and removes the command", async () => {
    const seen: unknown[] = [];
    writeFileSync(
      join(dir, "a.json"),
      JSON.stringify({ id: "a", action: "write-off", purchase: "p1", note: "why" }),
    );
    await applyCommandFiles(dir, async (command) => {
      seen.push(command);
      return { ok: true, message: "done" };
    });
    expect(seen).toEqual([{ id: "a", action: "write-off", purchase: "p1", note: "why" }]);
    expect(existsSync(join(dir, "a.json"))).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "a.result.json"), "utf8"))).toEqual({
      ok: true,
      message: "done",
    });
  });

  it("leaves a half-written file and a result file alone, and reports a file that is not a command", async () => {
    writeFileSync(join(dir, "b.json.tmp"), '{"id":');
    writeFileSync(join(dir, "old.result.json"), "{}");
    writeFileSync(join(dir, "bad.json"), "not json");
    let calls = 0;
    await applyCommandFiles(dir, async () => {
      calls++;
      return { ok: true, message: "" };
    });
    expect(calls).toBe(0);
    expect(readdirSync(dir).sort()).toEqual(["b.json.tmp", "bad.result.json", "old.result.json"]);
    expect(JSON.parse(readFileSync(join(dir, "bad.result.json"), "utf8"))).toMatchObject({ ok: false });
  });

  it("keeps the command when applying it throws, so it is tried again and never half-recorded", async () => {
    writeFileSync(join(dir, "c.json"), JSON.stringify({ id: "c", action: "adopt", signature: "s" }));
    await applyCommandFiles(dir, async () => {
      throw new Error("RPC down");
    });
    expect(readdirSync(dir)).toEqual(["c.json"]);
  });

  it("does nothing when the folder is missing", async () => {
    await expect(
      applyCommandFiles(join(dir, "nope"), async () => ({ ok: true, message: "" })),
    ).resolves.toBeUndefined();
  });
});
