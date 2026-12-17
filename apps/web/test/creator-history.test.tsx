// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import Pages from "@/app/token-pack/pages/page";
import { checkAccess, creatorRequest, pageListKey, saveLocalDraft } from "@/lib/data/community";
import type { Owned } from "@/lib/tokenPack/community";
import { createRoot } from "./helpers/dataRoot";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/WalletContext", () => {
  const wallet = { address: "ben" };
  return { useWallet: () => ({ wallet }) };
});
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/lib/data/community", async (original) => ({
  ...(await original<typeof import("@/lib/data/community")>()),
  checkAccess: vi.fn(),
  creatorRequest: vi.fn(),
}));
vi.mock("@/app/token-pack/preview/Editor", () => ({
  Draft: ({ initial, approved }: { initial: Owned; approved: boolean }) => (
    <p>
      {initial.draft.title} {approved ? "Publish" : "Save draft"}
    </p>
  ),
}));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const host = document.createElement("div");
const draft = {
  mint: "mint",
  title: "Before",
  packs: ["a"],
  intro: "",
  social: "",
  logo: "",
  wrapper: "",
  background: "",
  color: "#abcdef",
  ground: "#123456",
  finish: "Classic",
  prefer: "",
} as const;
function save(title: string) {
  return saveLocalDraft("ben", { ...draft, title, packs: ["a"] });
}
afterEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/token-pack/pages");
});
it("checks local draft ownership so an approved creator can publish", async () => {
  const root = createRoot(host);
  root.client.setQueryData(pageListKey("ben"), { pages: [] });
  save("Before");
  vi.mocked(checkAccess).mockResolvedValueOnce("approved");
  await act(async () => root.render(<Pages />));
  await act(async () => host.querySelector<HTMLButtonElement>(".page-actions button")?.click());
  expect(checkAccess).toHaveBeenCalledOnce();
  expect(host.textContent).toBe("Before Publish");
  await act(async () => root.unmount());
});
it("reads the latest saved draft on forward navigation", async () => {
  const root = createRoot(host);
  root.client.setQueryData(pageListKey("ben"), { pages: [] });
  save("Before");
  vi.mocked(checkAccess).mockResolvedValueOnce("approved");
  await act(async () => root.render(<Pages />));
  await act(async () => host.querySelector<HTMLButtonElement>(".page-actions button")?.click());
  const edit = location.href;
  expect(host.textContent).toBe("Before Publish");
  save("After");
  window.history.replaceState(null, "", "/token-pack/pages");
  await act(async () => root.render(<Pages />));
  expect(host.textContent).toContain("Draft");
  window.history.replaceState(null, "", edit);
  await act(async () => root.render(<Pages />));
  expect(host.textContent).toBe("After Publish");
  await act(async () => root.unmount());
});

it("publishes the stored design directly with one signed action", async () => {
  const root = createRoot(host);
  const page: Owned = {
    id: "owned",
    live: false,
    revision: 7,
    draft: {
      ...draft,
      packs: ["a"],
      layout: "Gallery",
      finish: "Poster",
      logo: "logo",
      background: "sky",
      wrapper: "wrap",
    },
  };
  root.client.setQueryData(pageListKey("ben"), {
    pages: [{ id: page.id, title: page.draft.title, mint: page.draft.mint, live: false, owned: page }],
  });
  vi.mocked(creatorRequest).mockResolvedValueOnce({ ...page, live: true });
  await act(async () => root.render(<Pages />));
  await act(async () => host.querySelector<HTMLButtonElement>(".page-actions button.primary")?.click());
  expect(creatorRequest).toHaveBeenCalledExactlyOnceWith(
    root.client,
    { address: "ben" },
    { action: "publish", id: "owned", revision: 7, draft: page.draft },
  );
  expect(host.textContent).toContain("Published");
  await act(async () => root.unmount());
});

it("does not navigate after leaving while the wallet is checking access", async () => {
  const root = createRoot(host);
  root.client.setQueryData(pageListKey("ben"), { pages: [] });
  save("Before");
  const pending = Promise.withResolvers<"approved">();
  vi.mocked(checkAccess).mockReturnValueOnce(pending.promise);
  await act(async () => root.render(<Pages />));
  await act(async () => host.querySelector<HTMLButtonElement>(".page-actions button")?.click());
  await act(async () => root.unmount());
  await act(async () => pending.resolve("approved"));
  expect(location.search).toBe("");
});

it("uses the public host and copies the full canonical link in fixtures", async () => {
  const { MyPages } = await import("@/components/tokens/Creator");
  const root = createRoot(host);
  const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  root.client.setQueryData(pageListKey("ben"), { pages: [{ id: "a", mint, title: "Bonk", live: true }] });
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await act(async () => root.render(<MyPages fixture open={() => {}} />));
  expect(host.querySelector("li a")?.textContent).toBe("kasor.app/tokens/DezX…B263");
  await act(async () => host.querySelector<HTMLButtonElement>("li button")?.click());
  expect(write).toHaveBeenCalledWith(`https://kasor.app/tokens/${mint}`);
  write.mockRestore();
  await act(async () => root.unmount());
});

it("copies the owner's plain link and an attributed button for the same mint", async () => {
  const { Creator } = await import("@/components/tokens/Creator");
  const root = createRoot(host);
  const page: Owned = { id: "id", revision: 1, live: true, draft: { ...draft, packs: ["a"] } };
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await act(async () =>
    root.render(
      <Creator saved={page} draft={page.draft} approved invalid={false} canPublish onSaved={() => {}} />,
    ),
  );
  const href = `${window.location.origin}/tokens/mint`;
  expect(host.querySelector(".creator-tools a")?.getAttribute("href")).toBe(href);
  for (const button of host.querySelectorAll<HTMLButtonElement>("#studio-inputs .creator-tools button"))
    await act(async () => button.click());
  expect(write).toHaveBeenCalledWith(href);
  expect(write).toHaveBeenCalledWith(expect.stringContaining(`href="${href}?source=button"`));
  write.mockRestore();
  await act(async () => root.unmount());
});
