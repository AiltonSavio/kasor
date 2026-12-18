import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const web = join(__dirname, "..");
const src = join(web, "src");

function files(dir: string, ends: string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, ends);
    return ends.some((end) => name.endsWith(end)) ? [path] : [];
  });
}

/** The looks an error or a warning had before the toast. None comes back. */
const RETIRED = [
  "error",
  "checkout-error",
  "tk-problem",
  "tk-problem-box",
  "owned-checkout-notice",
  "tc-notice",
];

const HOW =
  "An error or a warning is a toast: useToast()({ kind, text, action }) for something that just happened, or " +
  "<ToastOf words={...} /> for words a screen holds (components/Toasts.tsx). Only a field's own problem, a screen " +
  'whose whole content is the problem, or why a button is disabled stays in the page, as <InPlace because="..."> ' +
  "(components/InPlace.tsx). Neither takes a class or a role from the caller.";

/** The toast and the in-place message are the only two that announce a problem themselves. */
const SAY_IT = ["src/components/Toasts.tsx", "src/components/InPlace.tsx"];

/**
 * The checkout's messages, moved last: the sale fix and the checkout's terms are changing these files. Each
 * entry counts the alert roles and the retired class names the file still holds; a number only goes down, and
 * the entry goes with its last one.
 */
const NOT_MOVED_YET: Record<string, { alerts: number; classes: number }> = {};

const name = `(?:${RETIRED.join("|")})`;
/** `role="alert"` however it is quoted or wrapped, and a role computed by the toast's own rule. */
const ALERT = /\brole\s*[=:]\s*\{?\s*["'`]alert["'`]|\broleOf\(/g;
/** A retired name standing as a whole class inside a string or as an object key, which is how a class is written. */
const CLASS_IN_CODE = new RegExp(
  `(?<=["'\`\\s])(?<![!=]==\\s*["'\`])${name}(?=["'\`\\s]|\\$\\{)|(?<=[{,]\\s*)(?:${name}|["']${name}["'])(?=\\s*:)`,
  "g",
);
/** A retired class in a selector, and not the toast's own kind (`.toast.error`). */
const CLASS_IN_CSS = new RegExp(`(?<!\\.toast(?=\\.error(?![\\w-])))\\.${name}(?![\\w-])`, "g");

/** A retired class in a script's selector. Not `error`: there `.error` is a property far more often than a class. */
const CLASS_IN_SCRIPT = new RegExp(`\\.(?:${RETIRED.filter((n) => n !== "error").join("|")})(?![\\w-])`, "g");

/** The text of every `className={...}` or `className="..."` in a file, braces matched. */
function classNames(text: string): string[] {
  const found: string[] = [];
  for (const at of text.matchAll(/className=/g)) {
    const open = (at.index ?? 0) + at[0].length;
    if (text[open] === '"') found.push(text.slice(open, text.indexOf('"', open + 1) + 1));
    if (text[open] !== "{") continue;
    let depth = 0;
    let end = open;
    do {
      if (text[end] === "{") depth++;
      if (text[end] === "}") depth--;
      end++;
    } while (depth > 0 && end < text.length);
    found.push(text.slice(open, end));
  }
  return found;
}

/** The selectors of a stylesheet: what stands before each `{`. */
const selectors = (css: string) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("}")
    .map((rule) => rule.split("{")[0] ?? "");

function old(path: string, text: string): { alerts: string[]; classes: string[] } {
  // A check script finds a message by its selector, so an old class there waits for something never drawn.
  if (path.endsWith(".mjs")) return { alerts: [], classes: text.match(CLASS_IN_SCRIPT) ?? [] };
  if (path.endsWith(".css"))
    return { alerts: [], classes: selectors(text).flatMap((s) => s.match(CLASS_IN_CSS) ?? []) };
  return {
    alerts: text.match(ALERT) ?? [],
    classes: classNames(text).flatMap((c) => c.match(CLASS_IN_CODE) ?? []),
  };
}

const found = new Map(
  [...files(src, [".tsx", ".css"]), ...files(join(web, "scripts"), [".mjs"])]
    .map((path) => [relative(web, path), old(relative(web, path), readFileSync(path, "utf8"))] as const)
    .filter(([file, o]) => !SAY_IT.includes(file) && o.alerts.length + o.classes.length > 0),
);
const none = { alerts: 0, classes: 0 };

describe("every error and warning is a toast", () => {
  it("no component draws its own alert or wears a retired look", () => {
    const back = [...found]
      .filter(([file, o]) => {
        const kept = NOT_MOVED_YET[file] ?? none;
        return o.alerts.length > kept.alerts || o.classes.length > kept.classes;
      })
      .map(([file, o]) => `${file}: ${[...o.alerts, ...o.classes].join(", ")}`);
    expect(back, HOW).toEqual([]);
  });

  it("a file that moved its messages comes off the not-moved-yet list", () => {
    const stale = Object.entries(NOT_MOVED_YET)
      .map(([file, kept]) => {
        const o = found.get(file);
        return { file, kept, holds: { alerts: o?.alerts.length ?? 0, classes: o?.classes.length ?? 0 } };
      })
      .filter(({ kept, holds }) => kept.alerts !== holds.alerts || kept.classes !== holds.classes)
      .map(({ file, holds }) => `${file}: now holds ${JSON.stringify(holds)}`);
    expect(stale, "Lower the numbers, or delete the entry when both reach 0.").toEqual([]);
  });

  it.each([
    '<p className="error" role="alert">',
    "<p role={'alert'}>",
    "<p role={`alert`}>",
    '<p role={"alert" as const}>',
    '<p role={roleOf("error")}>',
    "<p className={`error $" + "{extra}`}>",
    "<p className={`note $" + "{bad ? 'tk-problem' : ''}`}>",
    '<p className={cn("tk-problem", { on: x })}>',
    "<p className={cx({ error: bad })}>",
    '<p className={["note", failed && "checkout-error"].join(" ")}>',
  ])("the guard sees %s", (code) => {
    const o = old("x.tsx", code);
    expect(o.alerts.length + o.classes.length).toBeGreaterThan(0);
  });

  it.each([
    ".tk-stage > :is(.tk-note, .tk-problem) {\n  margin: 0;\n}",
    "p.error {\n  color: red;\n}",
    ".checkout-error { color: red; }",
    ".toast.tk-problem {\n}",
  ])("the guard sees the selector of %s", (css) => {
    expect(old("x.css", css).classes).toHaveLength(1);
  });

  it("the guard sees an old class in a check script's selector", () => {
    expect(old("scripts/x.mjs", `document.querySelector("main .tk-problem[role=alert]")`).classes).toEqual([
      ".tk-problem",
    ]);
  });

  it.each([
    [".toast.error {\n  --toast-ink: var(--error);\n}", "x.css"],
    [".checkout-error-row {\n  color: var(--error);\n}", "x.css"],
    ['<p className="in-place">{error}</p>', "x.tsx"],
    ['<Field error={problem} className="field-error" />', "x.tsx"],
    ['<p className={state.kind === "error" ? "note" : "muted"}>', "x.tsx"],
    ["if (result.error) throw result.error;", "scripts/x.mjs"],
  ])("the guard lets %s be", (code, path) => {
    const o = old(path, code);
    expect([...o.alerts, ...o.classes]).toEqual([]);
  });
});
