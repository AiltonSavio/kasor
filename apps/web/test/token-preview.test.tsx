import { expect, it } from "vitest";
import { deviceSizes, editorLinks, linkFields } from "@/app/token-pack/preview/validation";

it("uses one native viewport for each device", () => {
  expect(deviceSizes).toEqual({ Phone: [390, 844], Laptop: [1440, 900] });
});
it("assigns saved links by host and supports short forms without allowing unsafe links", () => {
  expect(linkFields("https://t.me/k https://site.com https://x.com/k")).toEqual([
    "https://site.com",
    "https://x.com/k",
    "https://t.me/k",
  ]);
  expect(editorLinks(["site.com", "@k", "t.me/k"])).toBe("https://site.com https://x.com/k https://t.me/k");
  for (const link of ["javascript:evil", "http://example.com", "https://me:pw@example.com", "a b"])
    expect(editorLinks([link])).toBeUndefined();
});
it("keeps only the latest local preview draft per wallet and mint", async () => {
  const { vi } = await import("vitest");
  const { localDrafts, saveLocalDraft, clearPublishedDraft } = await import("@/lib/data/community");
  const data = new Map();
  vi.stubGlobal("localStorage", { getItem: data.get.bind(data), setItem: data.set.bind(data) });
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  try {
    const draft = {
      mint: "one",
      packs: ["pack"],
      title: "First",
      intro: "",
      logo: "",
      background: "",
      wrapper: "",
      social: "",
      prefer: "",
      finish: "Classic" as const,
      color: "#aaaaaa",
      ground: "#111111",
    };
    const old = saveLocalDraft("a", draft);
    const last = saveLocalDraft("a", { ...draft, title: "Last" });
    clearPublishedDraft("a", old);
    expect(localDrafts("a")).toMatchObject([{ live: false, draft: { title: "Last" } }]);
    expect(localDrafts("b")).toEqual([]);
    clearPublishedDraft("a", last);
    expect(localDrafts("a")).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("paints the base artwork inside the legacy Poster when no wrapper is stored", async () => {
  const { vi } = await import("vitest");
  const paint = vi.fn();
  const ctx = new Proxy({ drawImage: paint } as Record<string, unknown>, {
    get: (obj, k: string) => obj[k] ?? (() => {}),
  });
  vi.stubGlobal(
    "Image",
    class {
      width = 600;
      height = 1000;
      async decode() {}
    },
  );
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx, toDataURL: () => "poster" }) });
  try {
    const { decorate } = await import("@/app/token-pack/preview/theme");
    await decorate("base", {
      color: "#000000",
      ground: "#ffffff",
      title: "Test",
      finish: "Poster",
      wrapper: "",
    });
    expect(paint).toHaveBeenNthCalledWith(3, paint.mock.calls[0][0], 84, 140, 432, 720);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("redirects a legacy page to the token and retains checkout context", async () => {
  const { LegacyMint } = await import("@/components/tokens/LegacyMint");
  const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  expect(() => LegacyMint({ mint, query: { source: "button" } })).toThrow(
    expect.objectContaining({ digest: expect.stringContaining(`/?token=${mint}&source=button`) }),
  );
});
