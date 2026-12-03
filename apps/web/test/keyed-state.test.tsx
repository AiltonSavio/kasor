// @vitest-environment happy-dom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import { useKeyedState } from "../src/lib/useKeyedState";

type Api = ReturnType<typeof useKeyedState<string, number>>;
let current: Api;
const rendered: (number | undefined)[] = [];
let commits = 0;
function Probe({ wallet }: { wallet: string }) {
  current = useKeyedState<string, number>(wallet);
  rendered.push(current[0]);
  useEffect(() => {
    commits++;
  });
  return null;
}

let root: Root;
const show = (wallet: string) => act(() => root.render(<Probe wallet={wallet} />));

beforeEach(() => {
  rendered.length = 0;
  document.body.innerHTML = '<div id="r"></div>';
  root = createRoot(document.getElementById("r") as HTMLElement);
});

describe("state kept for one key", () => {
  it("never shows a value read for another key, not even for one frame", () => {
    show("ana");
    act(() => current[1](5));
    rendered.length = 0;
    show("ben");
    expect(rendered).not.toContain(5);
    expect(current[0]).toBeUndefined();
  });

  it("ignores a late write for the key it left, and keeps the new key's value", () => {
    show("ana");
    const setForAna = current[1];
    show("ben");
    act(() => current[1](7));
    act(() => setForAna(5));
    expect(current[0]).toBe(7);
  });

  it("shows nothing when the key flips back before the new key's read lands", () => {
    show("ana");
    act(() => current[1](5));
    show("ben");
    show("ana");
    expect(current[0]).toBeUndefined();
  });

  it("does not render again when the same value is written", () => {
    show("ana");
    act(() => current[1](5));
    commits = 0;
    act(() => current[1](5));
    expect(commits).toBe(0);
  });
});
