import { describe, expect, it } from "vitest";
import { pageCode, serverCode } from "../src/lib/developers/checkoutGuide";
import { highlight } from "../src/lib/developers/highlight";

const SITE = "https://devnet.kasor.app";
const lineOf = (code: string, start: string) => {
  const line = highlight(code).find((l) =>
    l.tokens
      .map((t) => t.text)
      .join("")
      .startsWith(start),
  );
  if (!line) throw new Error(`no line starts with ${start}`);
  return line;
};
const kinds = (code: string, start: string) =>
  lineOf(code, start)
    .tokens.filter((t) => t.kind !== "plain")
    .map((t) => [t.kind, t.text]);

describe("the developer page's code colouring", () => {
  it("keeps every character: each line's indent and tokens give the code back", () => {
    for (const code of [pageCode(SITE), serverCode(SITE)]) {
      const back = highlight(code)
        .map((l) => " ".repeat(l.indent) + l.tokens.map((t) => t.text).join(""))
        .join("\n");
      expect(back).toBe(code);
    }
  });

  it("counts each line's leading spaces as its indent", () => {
    expect(lineOf(pageCode(SITE), "openPackCheckout,").indent).toBe(2);
    expect(lineOf(pageCode(SITE), "kasorUrl:").indent).toBe(4);
  });

  it("colours keywords, strings and the names called", () => {
    expect(kinds(pageCode(SITE), "} from")).toEqual([
      ["keyword", "from"],
      ["string", '"./kasor-checkout"'],
    ]);
    expect(kinds(pageCode(SITE), "const result")).toEqual([
      ["keyword", "const"],
      ["keyword", "await"],
      ["call", "openPackCheckout"],
    ]);
  });

  it("reads a comment to the end of its line, apostrophes and all", () => {
    expect(kinds(pageCode(SITE), "// Your own server's")).toEqual([
      ["comment", "// Your own server's two routes (next step)."],
    ]);
  });

  it("reads a template string whole, with its placeholders", () => {
    const claim = ["`/$", "{result.session}/claim`"].join("");
    expect(kinds(serverCode(SITE), claim)).toEqual([["string", claim]]);
  });
});
