// @vitest-environment happy-dom
// Ticket 43: a closed Loan's receipt offers Share. It opens a sheet with the card, a choice of PNL, ROI or both, buttons that
// open X, Telegram and WhatsApp with the image copied to paste, the phone's own share sheet where it can take a file, Copy
// image and Download.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareCardButton } from "@/components/ShareCardButton";
import type { ShareFacts } from "@/lib/shareCard";

const facts: ShareFacts = {
  cardName: "Charizard ex",
  borrowed: 20_000_000n,
  fee: 200_000n,
  outcome: { kind: "kept" },
  venue: {
    kind: "trade",
    title: "SOL Long 3x",
    result: 2_000_000n,
    practice: true,
    heading: "SOL Perpetual",
    side: { label: "Long", tone: "profit" },
    leverage: 3,
    base: 20_000_000n,
    columns: [
      { label: "Entry Price", value: "71.37" },
      { label: "Exit Price", value: "73.75" },
    ],
  },
  devnet: true,
};

let root: Root;
let host: HTMLDivElement;
const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
const render = vi.fn(async (..._args: unknown[]) => png);

class FakeClipboardItem {
  constructor(public items: Record<string, Blob>) {}
}

function mount() {
  act(() => {
    root.render(
      <ShareCardButton
        facts={facts}
        card="Card1111"
        imageUrl="https://img/x.png"
        render={render}
        site="https://kasor.test"
      />,
    );
  });
}

const find = (name: RegExp) =>
  [...document.querySelectorAll("button, a")].find((b) =>
    name.test((b.getAttribute("aria-label") ?? b.textContent ?? "").trim()),
  ) as HTMLElement | undefined;

async function press(name: RegExp) {
  const el = find(name);
  if (!el) throw new Error(`no ${name}`);
  await act(async () => {
    el.click();
  });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  render.mockClear();
  URL.createObjectURL = vi.fn(() => "blob:share-1");
  URL.revokeObjectURL = vi.fn();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Share on a closed Loan", () => {
  it("opens the sheet with the card, PNL and ROI both shown at first", async () => {
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined });
    mount();
    await press(/^Share$/);
    const dialog = document.querySelector("dialog[open]");
    expect(host.contains(dialog)).toBe(false);
    const img = dialog?.querySelector("img");
    expect(img?.getAttribute("src")).toBe("blob:share-1");
    expect(img?.getAttribute("alt")).toBe("SOL Perpetual Long 3x: +2.00 USDC, +10.00%");
    expect(render.mock.calls[0]?.[1]).toMatchObject({ figures: { hero: "+2.00 USDC", sub: "+10.00%" } });
    expect(find(/^PNL & ROI$/)?.getAttribute("aria-pressed")).toBe("true");
  });

  it("draws the card again with only the figure the Player picks", async () => {
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined });
    mount();
    await press(/^Share$/);
    await press(/^ROI$/);
    expect(render.mock.calls.at(-1)?.[1]).toMatchObject({ figures: { hero: "+10.00%", sub: undefined } });
    expect(find(/^ROI$/)?.getAttribute("aria-pressed")).toBe("true");
    await press(/^PNL$/);
    expect(render.mock.calls.at(-1)?.[1]).toMatchObject({ figures: { hero: "+2.00 USDC", sub: undefined } });
  });

  it("copies the image and opens X's composer with the words and the link", async () => {
    const write = vi.fn(async (_items: unknown[]) => undefined);
    const open = vi.fn();
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined, clipboard: { write } });
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    vi.stubGlobal("open", open);
    mount();
    await press(/^Share$/);
    await press(/^Post on X$/);
    const items = write.mock.calls[0]?.[0] as FakeClipboardItem[] | undefined;
    expect(items?.[0]?.items["image/png"]).toBe(png);
    const url = new URL(String(open.mock.calls[0]?.[0]));
    expect(url.host).toBe("x.com");
    expect(url.searchParams.get("text")).toContain("+2.00 USDC");
    expect(url.searchParams.get("url")).toBe("https://kasor.test");
    expect(open.mock.calls[0]?.[1]).toBe("_blank");
    expect(document.querySelector("dialog[open]")?.textContent).toContain(
      "Image copied: paste it into your post.",
    );
  });

  it("opens Telegram and WhatsApp the same way, and says when the image could not be copied", async () => {
    const open = vi.fn();
    vi.stubGlobal("navigator", {
      ...navigator,
      canShare: undefined,
      share: undefined,
      clipboard: {
        write: async () => {
          throw new Error("NotAllowedError");
        },
      },
    });
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    vi.stubGlobal("open", open);
    mount();
    await press(/^Share$/);
    await press(/^Share on Telegram$/);
    await press(/^Share on WhatsApp$/);
    expect(open.mock.calls.map((c) => new URL(String(c[0])).host)).toEqual(["t.me", "wa.me"]);
    expect(document.querySelector("dialog[open]")?.textContent).toMatch(
      /could not copy the image.*Download/i,
    );
  });

  it("offers the phone's own share sheet with the PNG where it can take a file", async () => {
    const share = vi.fn(async (_data: ShareData) => undefined);
    vi.stubGlobal("navigator", { ...navigator, canShare: () => true, share });
    mount();
    await press(/^Share$/);
    await press(/^More$/);
    const data = share.mock.calls[0]?.[0];
    const file = data?.files?.[0] as File;
    expect(file.type).toBe("image/png");
    expect(file.name).toMatch(/^kasor-.*\.png$/);
    expect(data?.text).toContain("+2.00 USDC");
  });

  it("has no More button where the browser cannot share a file", async () => {
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined });
    mount();
    await press(/^Share$/);
    expect(find(/^More$/)).toBeUndefined();
  });

  it("downloads and copies the PNG", async () => {
    const write = vi.fn(async (_items: unknown[]) => undefined);
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined, clipboard: { write } });
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    mount();
    await press(/^Share$/);
    const download = find(/^Download$/);
    expect(download?.getAttribute("href")).toBe("blob:share-1");
    expect(download?.getAttribute("download")).toMatch(/^kasor-.*\.png$/);
    await press(/^Copy image$/);
    expect(write).toHaveBeenCalledTimes(1);
    expect(find(/^Copied$/)).toBeDefined();
  });

  it("puts focus back on Share when the sheet closes", async () => {
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined });
    mount();
    await press(/^Share$/);
    await act(async () => {
      document.querySelector<HTMLButtonElement>("dialog[open] .dialog-x")?.click();
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Share");
  });

  it("says so when the image cannot be made", async () => {
    render.mockRejectedValueOnce(new Error("no canvas"));
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined });
    mount();
    await press(/^Share$/);
    expect(document.querySelector("[role=alert]")?.textContent).toMatch(/could not make the image/i);
  });
});
