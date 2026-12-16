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
it("uses the base Pouch for a legacy Poster with the saved mark and name", async () => {
  const { tokenSeal } = await import("@/lib/tokenMedallion");
  const { pouchFace } = await import("@/lib/pouchFace");
  const design = { finish: "Poster", wrapper: "", title: "Test", logo: "/mark.webp" };
  const face = pouchFace(
    { price: 25, category: "Mixed", ...tokenSeal({ image: "/token.webp", symbol: "ABC" }, design) },
    "ready",
  );
  expect(face.art).toBe("/packs/token/mixed-25.webp");
  expect(face.name?.text).toBe("TEST");
  expect(face.mark).toEqual({ kind: "logo", src: "/mark.webp" });
});
it("redirects a legacy page to the token and retains checkout context", async () => {
  const { LegacyMint } = await import("@/components/tokens/LegacyMint");
  const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  expect(() => LegacyMint({ mint, query: { source: "button" } })).toThrow(
    expect.objectContaining({ digest: expect.stringContaining(`/?token=${mint}&source=button`) }),
  );
});
