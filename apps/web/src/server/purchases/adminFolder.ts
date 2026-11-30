// Operator commands for the purchase service (ticket 61). No second process can open the purchase file, so the operator's
// scripts write a command as `<name>.json` into a folder only the service's user can write (written as `.tmp` and renamed,
// so a half-written file is never read). The service applies it, writes `<name>.result.json` and removes the command.
// A command's own id makes it apply once, whatever happens to the files.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type CommandResult = { ok: boolean; message: string; replay?: boolean };

export async function applyCommandFiles(
  dir: string,
  apply: (command: Record<string, unknown>) => Promise<CommandResult>,
): Promise<void> {
  if (!existsSync(dir)) return;
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.endsWith(".result.json"))
    .sort();
  for (const file of files) {
    const path = join(dir, file);
    const resultPath = join(dir, file.replace(/\.json$/, ".result.json"));
    const finish = (result: CommandResult) => {
      writeFileSync(`${resultPath}.tmp`, JSON.stringify(result));
      renameSync(`${resultPath}.tmp`, resultPath);
      rmSync(path, { force: true });
    };
    let command: unknown;
    try {
      command = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      finish({ ok: false, message: "the file is not JSON" });
      continue;
    }
    if (typeof command !== "object" || command === null || Array.isArray(command)) {
      finish({ ok: false, message: "the file is not a command" });
      continue;
    }
    try {
      finish(await apply(command as Record<string, unknown>));
    } catch {
      // left in place: the next pass tries again, and the command's id keeps it from applying twice
    }
  }
}
