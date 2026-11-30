// @vitest-environment happy-dom
// Ticket 43: a closed Loan's receipt offers Share. On a phone that can share files it opens the share sheet with the PNG; elsewhere
// it shows the image with Download and Copy image.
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
  venue: { kind: "trade", title: "SOL Long 3x", result: 2_000_000n, practice: true },
  devnet: true,
};

let root: Root;
let host: HTMLDivElement;
const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
const render = vi.fn(async () => png);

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

async function press(name: RegExp) {
  const button = [...document.querySelectorAll("button, a")].find((b) => name.test(b.textContent ?? ""));
  if (!button) throw new Error(`no ${name}`);
  await act(async () => {
    (button as HTMLElement).click();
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
  it("opens the phone's share sheet with the card as a PNG and the headline with the app's address", async () => {
    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, canShare: () => true, share });
    mount();
    await press(/^Share$/);
    expect(render).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(1);
    const data = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(data.files).toHaveLength(1);
    const file = data.files?.[0] as File;
    expect(file.type).toBe("image/png");
    expect(file.name).toMatch(/^kasor-.*\.png$/);
    expect(data.text).toContain("Kept the slab + $1.80 practice profit");
    expect(data.text).toContain("https://kasor.test");
    expect(document.querySelector("dialog[open]")).toBeNull();
  });

  it("says nothing when the Player closes the share sheet", async () => {
    const share = vi.fn(async () => {
      throw new DOMException("cancelled", "AbortError");
    });
    vi.stubGlobal("navigator", { ...navigator, canShare: () => true, share });
    mount();
    await press(/^Share$/);
    expect(document.querySelector("[role=alert]")).toBeNull();
  });

  it("elsewhere shows the image with Download and Copy image, and copies it as a PNG", async () => {
    const write = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined, clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(public items: Record<string, Blob>) {}
      },
    );
    mount();
    await press(/^Share$/);
    const dialog = document.querySelector("dialog[open]");
    expect(dialog).not.toBeNull();
    const img = dialog?.querySelector("img");
    expect(img?.getAttribute("src")).toBe("blob:share-1");
    expect(img?.getAttribute("alt")).toBe("Kept the slab + $1.80 practice profit");
    const download = [...(dialog?.querySelectorAll("a") ?? [])].find((a) =>
      /Download/.test(a.textContent ?? ""),
    );
    expect(download?.getAttribute("href")).toBe("blob:share-1");
    expect(download?.getAttribute("download")).toMatch(/^kasor-.*\.png$/);
    await press(/Copy image/);
    expect(write).toHaveBeenCalledTimes(1);
    const item = (write.mock.calls[0] as unknown as [{ items: Record<string, Blob> }[]])[0][0];
    expect(item.items["image/png"]).toBe(png);
    expect(dialog?.textContent).toContain("Copied");
  });

  it("is shown outside the receipt's buttons, and closing it puts focus back on Share", async () => {
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined });
    mount();
    await press(/^Share$/);
    const dialog = document.querySelector("dialog[open]");
    expect(host.contains(dialog)).toBe(false);
    const close = dialog?.querySelector<HTMLButtonElement>(".dialog-x");
    await act(async () => {
      close?.click();
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    });
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Share");
  });

  it("says so when the browser refuses to copy an image, and Download still works", async () => {
    const write = vi.fn(async () => {
      throw new Error("NotAllowedError");
    });
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined, share: undefined, clipboard: { write } });
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(public items: Record<string, Blob>) {}
      },
    );
    mount();
    await press(/^Share$/);
    await press(/Copy image/);
    expect(document.querySelector("dialog[open]")?.textContent).toMatch(/could not copy.*Download/i);
  });

  it("says so when the image cannot be made", async () => {
    render.mockRejectedValueOnce(new Error("no canvas"));
    vi.stubGlobal("navigator", { ...navigator, canShare: () => true, share: vi.fn() });
    mount();
    await press(/^Share$/);
    expect(document.querySelector("[role=alert]")?.textContent).toMatch(/could not make the image/i);
  });
});
