import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const preload = vi.hoisted(() => vi.fn());
vi.mock("react-dom", async (original) => ({ ...(await original<typeof import("react-dom")>()), preload }));

import { Treasury } from "@/components/Treasury";
import { VaultStage } from "@/components/VaultStage";
import { CREATOR_SMALL_ART_TO, SMALL_ART_TO, TREASURY_ART, vaultArt } from "@/lib/stageArt";

const root = join(__dirname, "..");
const cssFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? cssFiles(join(dir, entry.name))
      : entry.name.endsWith(".css")
        ? [join(dir, entry.name)]
        : [],
  );
const sheets = cssFiles(join(root, "src")).map((file) => ({ file, css: readFileSync(file, "utf8") }));
const globals = sheets.find((s) => s.file.endsWith("app/globals.css"))?.css ?? "";
const asked = () => preload.mock.calls.map(([href, options]) => ({ href, media: options?.media }));

beforeEach(() => preload.mockClear());

describe("stage art", () => {
  it("every picture a stylesheet draws is in the public folder", () => {
    const missing = sheets.flatMap(({ file, css }) =>
      [...css.matchAll(/url\("(\/[^"]+)"\)/g)]
        .map((m) => m[1] as string)
        .filter((path) => !existsSync(join(root, "public", path)))
        .map((path) => `${file}: ${path}`),
    );
    expect(missing).toEqual([]);
  });

  it("a Pack Split's result paints its tier only into its picture, over the page's dark", () => {
    const rule = globals.match(/\.split-reveal::before \{[^}]*background:[^}]*\}/)?.[0] ?? "";
    expect(rule).toContain(`url("${TREASURY_ART}")`);
    expect(rule).toMatch(/linear-gradient\(var\(--tier[^;]*url\([^;]*var\(--ground\);/s);
    expect(rule).toContain("background-blend-mode: multiply, normal;");
  });

  it("a Card's stage is lit by its rarity alone, and asks for no picture", () => {
    renderToString(<Treasury className="card-page-slab" />);
    expect(asked()).toEqual([]);
    const light = sheets.find((s) => s.file.endsWith("card-light.css"))?.css ?? "";
    expect(light).toContain("--light: var(--tier,");
    expect(light).not.toContain("url(");
  });

  it("a vault stage asks for the pictures it draws, each in the size its window gets", () => {
    renderToString(<VaultStage spotlight={false}>pack</VaultStage>);
    expect(asked()).toEqual(vaultArt(["door", "floor"]));
    preload.mockClear();
    renderToString(<VaultStage>packs</VaultStage>);
    expect(asked()).toEqual(vaultArt(["door", "floor", "beam"]));
    expect(vaultArt(["floor"])).toEqual([
      { href: "/vault/small/ground.webp", media: "(max-width: 600px)" },
      { href: "/vault/ground.webp", media: "(min-width: 601px)" },
    ]);
  });

  it("the pictures asked for are the ones the stylesheet draws, switched at the same width", () => {
    for (const { href } of vaultArt(["door", "floor", "beam"])) expect(globals).toContain(`url("${href}")`);
    const small = globals.match(
      new RegExp(`@media \\(max-width: ${SMALL_ART_TO}px\\) \\{\\s*\\.stage-floor \\{[^}]*\\}`),
    )?.[0];
    expect(small).toContain("/vault/small/ground.webp");
    const creator = sheets.find((s) => s.file.endsWith("creator-entry.css"))?.css ?? "";
    const wide = creator.slice(creator.indexOf(`@media (min-width: ${CREATOR_SMALL_ART_TO + 1}px)`));
    expect(creator.slice(0, creator.length - wide.length)).not.toContain('url("/vault/ground.webp")');
    expect(wide).toContain('url("/vault/ground.webp")');
  });
});
