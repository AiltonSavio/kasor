import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { files, SRC_ROOT, withoutComments } from "./helpers/source-words";

describe("a dialog opens with the focus on itself, never on a ringed button", () => {
  it("every modal opens through showQuietly, the one place that decides its first focus", () => {
    const direct = files(SRC_ROOT)
      .filter((f) => !f.endsWith("quietFocus.ts"))
      .filter((f) => /\.showModal\(\)/.test(withoutComments(readFileSync(f, "utf8"))));
    expect(direct.map((f) => f.replace(SRC_ROOT, "src/"))).toEqual([]);
  });

  it("the container that takes the focus draws no ring", () => {
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    expect(css).toMatch(/dialog:focus,\s*\.card-wait-column:focus \{\s*outline: none;/);
  });
});
