export type TokenKind = "plain" | "keyword" | "string" | "comment" | "call";
export type CodeLine = { indent: number; tokens: { kind: TokenKind; text: string }[] };

const KEYWORDS = new Set([
  "async",
  "await",
  "const",
  "else",
  "from",
  "function",
  "if",
  "import",
  "let",
  "new",
  "return",
  "throw",
]);

/** Comments, strings (a template string whole), words and the rest, in the order they appear on a line. */
const TOKEN =
  /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|([A-Za-z_$][\w$]*)(?=(\s*\()?)|([^"'`/A-Za-z_$]+|.)/g;

function tokens(text: string): CodeLine["tokens"] {
  const out: CodeLine["tokens"] = [];
  const push = (kind: TokenKind, piece: string) => {
    const last = out.at(-1);
    if (kind === "plain" && last?.kind === "plain") last.text += piece;
    else out.push({ kind, text: piece });
  };
  for (const [piece, comment, string, word, call] of text.matchAll(TOKEN)) {
    if (comment) push("comment", piece);
    else if (string) push("string", piece);
    else if (word && KEYWORDS.has(word)) push("keyword", piece);
    else if (word && call !== undefined) push("call", piece);
    else push("plain", piece);
  }
  return out;
}

/**
 * The developer page's code as coloured lines. Each line keeps its indent apart, so a narrow screen can wrap a long
 * line under its own indent instead of running it off the page. Covers the page's own JavaScript, not the language.
 */
export function highlight(code: string): CodeLine[] {
  return code.split("\n").map((line) => {
    const text = line.trimStart();
    return { indent: line.length - text.length, tokens: tokens(text) };
  });
}
