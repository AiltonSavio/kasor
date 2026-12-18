import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const studio = readFileSync("src/app/token-pack/preview/preview.css", "utf8");
const sheet = studio.split("@media (max-width: 800px) {")[1].split("@media")[0];
const tokens = readFileSync("src/app/token-pack/pages/pages.css", "utf8").split(
  "@media (max-width: 600px) {",
)[1];

it("keeps the mint and link inputs at least 44px tall when studio styles load last", () => {
  expect(studio).toMatch(/\.token-studio input:not\(\[type\]\) \{[^}]*height: 44px;/);
  expect(studio).toMatch(/\.studio-colours label \{[^}]*height: 44px;/);
});
it("gives the phone setup and token actions 44px targets", () => {
  for (const selector of [".my-pages .page-options", ".my-pages .page-actions .btn"]) {
    expect(tokens.split(`${selector} {`)[1].split("}")[0]).toContain("min-height: 44px;");
  }
});
it("centres the address in a 44px hit area while keeping a line of space in the layout", () => {
  const rule = tokens.split(".token-card-head a {")[1].split("}")[0];
  expect(rule).toContain("min-height: 44px;");
  expect(rule).toContain("align-items: center;");
  expect(rule).toContain("margin-block: calc((1lh - 44px) / 2);");
});
it("gives the sheet a bounded panel in both states and reserves rows for the header, rip control, fields and Publish", () => {
  expect(sheet).not.toMatch(/\.studio-panel \{[^}]*display: contents/);
  expect(sheet).toMatch(/\.studio-panel \{[^}]*height: auto;[^}]*padding: 0;/);
  expect(sheet).toMatch(
    /\[data-expanded="true"\] \.studio-panel \{[^}]*grid-row: 2 \/ -1;[^}]*grid-template-rows: subgrid;/,
  );
  expect(sheet).toMatch(/#studio-inputs \{[^}]*grid-row: 3;[^}]*margin: 12px 0 0;/);
  expect(sheet).toMatch(/\.studio-panel > \.creator-tools \{[^}]*grid-row: 4;/);
});

it("keeps the entry's 50px mint field and Paste space above the shared text input rule", () => {
  const entry = readFileSync("src/components/tokens/creator-entry.css", "utf8");
  expect(entry).toMatch(
    /\.token-studio \.mint-field input:not\(\[type\]\) \{[^}]*height: 50px;[^}]*padding: 0 80px 0 14px;/,
  );
});

it("uses the shared header when disconnected", () => {
  expect(readFileSync("src/components/tokens/CreatorEntryView.tsx", "utf8")).toMatch(
    /<main className="page token-studio">\s*<SiteHeader \/>/,
  );
});
const entryCss = readFileSync("src/components/tokens/creator-entry.css", "utf8");
const pagesCss = readFileSync("src/app/token-pack/pages/pages.css", "utf8");
it("uses the Cards page wrapper and unmodified SiteHeader across creator routes and fixtures", () => {
  for (const file of [
    "token-pack/preview/page",
    "token-pack/pages/page",
    "dev/creator-fixtures",
    "dev/creator-entry/[state]/page",
    "dev/screens/[name]/page",
  ]) {
    const source = readFileSync(`src/app/${file}.tsx`, "utf8");
    expect(source.match(/<main className="page token-studio">\s*<SiteHeader \/>/g)?.length).toBe(
      file === "dev/creator-fixtures" ? 2 : 1,
    );
  }
  expect(studio + pagesCss + entryCss).not.toMatch(
    /\.token-studio[^{]*(?:\.site-header|\.wordmark|\.header-link|\.account-menu)|\.token-studio(?::has\([^)]+\))? \{[^}]*max-width/,
  );
});
it("shares the Cards heading scale, body and Button sizes", () => {
  for (const path of [
    "components/CardsScreen",
    "components/tokens/CreatorEntryView",
    "components/tokens/Creator",
    "app/token-pack/preview/Editor",
  ]) {
    expect(readFileSync(`src/${path}.tsx`, "utf8")).toMatch(/<h1 className="[^"]*screen-title/);
  }
  expect(studio + pagesCss + entryCss).not.toMatch(
    /(?:\.studio-panel|\.creator-intro|\.page-options|\.page-actions \.btn|\.studio-switch > \.btn) \{[^}]*font-size/,
  );
  expect(studio).toMatch(/\.studio-offer-heading \.btn \{[^}]*min-height:\s*44px/);
});

it("uses the standard primary button height and contains the desktop scroll area", () => {
  expect(studio).not.toMatch(/\.creator-tools \.btn.primary \{[^}]*min-height/);
  expect(studio).not.toMatch(/#studio-inputs \{[^}]*margin: -5px;/);
});
it("keeps a publish refusal beside the button even if the sheet was closed during signing", () => {
  expect(studio).toContain('.studio-drawer[data-expanded="false"] .creator-tools:not(:has([role="status"]))');
  expect(studio).toMatch(/\.creator-tools \[role="status"\] \{[^}]*margin: 0;/);
});
