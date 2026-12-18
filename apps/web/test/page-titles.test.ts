import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const app = join(__dirname, "../src/app");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const pages = files(app)
  .filter((path) => /\/page\.tsx$/.test(path))
  .map((path) => relative(app, path))
  .filter((path) => !path.startsWith("dev/"));

/** Pages that only send the visitor elsewhere: nobody reads their title. */
const SEND_ELSEWHERE = [
  "bets/[card]/[loan]/page.tsx",
  "loan/[card]/page.tsx",
  "packs/[code]/page.tsx",
  "packs/[code]/pack-or-pump/page.tsx",
  "predictions/[[...path]]/page.tsx",
  "tokens/[mint]/buy/[code]/page.tsx",
];

/**
 * A title set from the helpers of `lib/linkPreview.ts` (brand last, one place): a `title:` whose value is one of them,
 * or metadata returned whole by the token page's builder. Naming a helper elsewhere in the file does not count.
 */
const TITLE_BUILT =
  /\btitle\s*[:=]\s*(?:pageTitle\(|openTitle\(|tokenPageTitle\(|HOME_PAGE_TITLE\b)|\b(?:tokenLinkMetadata|plainLinkMetadata)\(/;

/** A page's own file, then each layout above it. */
function sources(page: string): string[] {
  const out = [readFileSync(join(app, page), "utf8")];
  for (let dir = dirname(page); ; dir = dirname(dir)) {
    const layout = join(app, dir, "layout.tsx");
    if (existsSync(layout)) out.push(readFileSync(layout, "utf8"));
    if (dir === ".") return out;
  }
}

const titled = (text: string) =>
  /export (?:const metadata|async function generateMetadata|function generateMetadata)/.test(text) &&
  TITLE_BUILT.test(text);

describe("every page has its own title, built by the one helper", () => {
  it("lists the pages it checks", () => {
    expect(pages.length).toBeGreaterThan(15);
    for (const page of SEND_ELSEWHERE) expect(pages, `${page} moved: update the list`).toContain(page);
  });

  it("no page that is read is left with the bare default title", () => {
    const bare = pages.filter(
      (page) => !SEND_ELSEWHERE.includes(page) && !sources(page).some((text) => titled(text)),
    );
    expect(
      bare,
      "Give each page `export const metadata = { title: pageTitle('<Page>') }` (lib/linkPreview.ts), or add a page that only redirects to SEND_ELSEWHERE",
    ).toEqual([]);
  });

  it("a page that only names a helper, without setting its title from one, is not titled", () => {
    expect(titled("export const metadata = { robots: { index: false } };\n<Chooser pageTitle={x} />")).toBe(
      false,
    );
    expect(
      titled("import { pageTitle } from '@/lib/linkPreview';\nexport const metadata = { title: 'Kasor' };"),
    ).toBe(false);
    expect(titled("export const metadata = { title: pageTitle('Risks') };")).toBe(true);
  });

  it("no title is written by hand with the brand somewhere else", () => {
    const handWritten = files(app)
      .filter((path) => /\.tsx?$/.test(path) && !relative(app, path).startsWith("dev/"))
      .filter((path) =>
        /title:\s*[`"'][^`"']*(?:·|\|)\s*(?:\$\{PRODUCT_NAME\}|Kasor)/.test(readFileSync(path, "utf8")),
      )
      .map((path) => relative(app, path));
    expect(handWritten, "Build it with pageTitle() so the brand stays last").toEqual([]);
  });
});
