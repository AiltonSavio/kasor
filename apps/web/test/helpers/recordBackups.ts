import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect } from "vitest";

export function backups(file: string, v: number) {
  const prefix = `${basename(file)}.v${v}.`;
  return readdirSync(dirname(file))
    .filter(
      (name) =>
        name.startsWith(prefix) &&
        /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.bak$/.test(name.slice(prefix.length)),
    )
    .map((name) => join(dirname(file), name));
}
export function backup(file: string, v: number) {
  const paths = backups(file, v);
  expect(paths).toHaveLength(1);
  return paths[0];
}

export function loadFixture(file: string, name: string) {
  writeFileSync(file, gunzipSync(readFileSync(`test/fixtures/${name}.sqlite.gz`)));
}
