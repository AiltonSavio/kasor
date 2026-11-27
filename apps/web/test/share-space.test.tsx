// Phone test 2026-11-26, defect 9: with a share waiting, the main page loaded without the banner's space and Rip moved 52 px down
// when the banner arrived. The page remembers whether a share was waiting last time and keeps its place while it reads again.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShareNotice } from "../src/components/ShareNotice";
import { expectShare, rememberShare } from "../src/lib/shareSpace";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("the waiting-share banner keeps its place while the balance is read", () => {
  it("is expected for a wallet that had a share waiting last time, and not otherwise", () => {
    const s = store();
    expect(expectShare(s, "W")).toBe(false);
    rememberShare(s, "W", 57_710_000n);
    expect(expectShare(s, "W")).toBe(true);
    expect(expectShare(s, "V")).toBe(false);
    rememberShare(s, "W", 0n);
    expect(expectShare(s, "W")).toBe(false);
  });

  it("while reading, an expected banner is drawn as a placeholder in the banner's own box", () => {
    const html = renderToStaticMarkup(<ShareNotice amount={undefined} expected />);
    expect(html).toContain('class="share-notice sk-share"');
    expect(html).toContain('aria-hidden="true"');
  });

  it("nothing while reading when none is expected, nothing for no share, the banner for a share", () => {
    expect(renderToStaticMarkup(<ShareNotice amount={undefined} expected={false} />)).toBe("");
    expect(renderToStaticMarkup(<ShareNotice amount={0n} expected />)).toBe("");
    expect(renderToStaticMarkup(<ShareNotice amount={57_710_000n} expected />)).toContain("$57.71");
  });
});
