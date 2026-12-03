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
    } catch {}
  }
}
