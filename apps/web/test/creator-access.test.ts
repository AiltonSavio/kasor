import { afterEach, expect, it, vi } from "vitest";
import { newDataClient } from "@/lib/data/client";
import { checkAccess, creatorRequest, pageListKey, signsForAccess } from "@/lib/data/community";
import { APPROVAL_WAIT } from "@/lib/wallet/wait";
import { setup } from "./helpers/creatorClient";
import { address, ana, ben, draft } from "./helpers/tokenCreator";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("coalesces access, remembers a decision across reload, and never reuses it for another mint", async () => {
  const { wallet, client } = setup();
  const check = () => checkAccess(client, wallet, draft.mint);
  expect(await Promise.all([check(), check()])).toEqual(["approved", "approved"]);
  expect(await checkAccess(newDataClient(), wallet, draft.mint)).toBe("approved");
  expect(wallet.signMessage).toHaveBeenCalledTimes(1);
  expect(await checkAccess(client, wallet, address(ben))).toBe("approved");
  expect(wallet.signMessage).toHaveBeenCalledTimes(2);
});
it("retries cancellation and transport failures only on explicit retry", async () => {
  const { wallet, client } = setup();
  wallet.signMessage.mockRejectedValueOnce(new Error("cancelled"));
  expect(await checkAccess(client, wallet, draft.mint)).toBe("failed");
  expect(await checkAccess(client, wallet, draft.mint)).toBe("failed");
  expect(wallet.signMessage).toHaveBeenCalledTimes(1);
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  expect(await checkAccess(client, wallet, draft.mint, true)).toBe("failed");
  expect(await checkAccess(client, wallet, draft.mint, true)).toBe("approved");
  expect(wallet.signMessage).toHaveBeenCalledTimes(2);
});
it("loads only this owner's stored documents when explicitly requested in the signed list", async () => {
  const { wallet, client, server } = setup();
  const page = await (await server.act({ action: "save", draft })).json();
  const list = await creatorRequest(client, wallet, { action: "list", includeDrafts: true });
  expect(list).toMatchObject({ pages: [{ owned: page }] });
  expect(wallet.signMessage).toHaveBeenCalledTimes(1);
  expect(await (await server.act({ action: "list", includeDrafts: true }, ana)).json()).toEqual({
    pages: [],
  });
  expect(client.getQueryData(pageListKey(wallet.address))).toEqual(list);
});
it("loads every owned page with one access prompt, on devnet", async () => {
  const { wallet, client, server } = setup();
  await server.act({ action: "save", draft });
  await server.act({ action: "save", draft: { ...draft, title: "Other" } });
  expect(await checkAccess(client, wallet, address(ben))).toBe("approved");
  expect(client.getQueryData(pageListKey(wallet.address))).toMatchObject({
    pages: [{ title: "Other", owned: { draft: { title: "Other" } } }, { title: draft.title }],
  });
  expect(wallet.signMessage).toHaveBeenCalledTimes(1);
});
it("never makes a partial list when publishing before discovery", async () => {
  const { wallet, client, server } = setup();
  await server.act({ action: "save", draft });
  await creatorRequest(client, wallet, { action: "publish", draft: { ...draft, title: "New" } });
  expect(client.getQueryData(pageListKey(wallet.address))).toMatchObject({
    pages: [
      { title: "New", live: true },
      { title: draft.title, live: false },
    ],
  });
  expect(wallet.signMessage).toHaveBeenCalledTimes(1);
});
it("saves, publishes and unpublishes with one signature each for a wallet that never listed its drafts", async () => {
  const { wallet, client } = setup();
  const saved = await creatorRequest<{ id: string; revision: number }>(client, wallet, {
    action: "save",
    draft,
  });
  expect(wallet.signMessage).toHaveBeenCalledTimes(1);
  const live = await creatorRequest<{ id: string; revision: number }>(client, wallet, {
    action: "publish",
    id: saved.id,
    revision: saved.revision,
    draft,
  });
  expect(wallet.signMessage).toHaveBeenCalledTimes(2);
  expect(client.getQueryData(pageListKey(wallet.address))).toMatchObject({ pages: [{ live: true }] });
  await creatorRequest(client, wallet, { action: "unpublish", id: live.id, revision: live.revision, draft });
  expect(wallet.signMessage).toHaveBeenCalledTimes(3);
  expect(client.getQueryData(pageListKey(wallet.address))).toMatchObject({ pages: [{ live: false }] });
});

it("updates a held list after Save and Publish, then rechecks ownership for Edit without signing again", async () => {
  const { wallet, client } = setup();
  const list = () => creatorRequest(client, wallet, { action: "list", includeDrafts: true });
  expect(await list()).toEqual({ pages: [] });
  const saved = await creatorRequest<{ id: string; revision: number }>(client, wallet, {
    action: "save",
    draft,
  });
  expect(await list()).toMatchObject({ pages: [{ live: false, owned: saved }] });
  const live = await creatorRequest(client, wallet, {
    action: "publish",
    id: saved.id,
    revision: saved.revision,
    draft,
  });
  expect(await list()).toMatchObject({ pages: [{ live: true, owned: live }] });
  expect(await checkAccess(client, wallet, draft.mint)).toBe("approved");
  expect(wallet.signMessage).toHaveBeenCalledTimes(3);
});
it("gives up on a wallet that never answers, and the next try asks it again", async () => {
  const { wallet, client } = setup();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    wallet.signMessage.mockReturnValueOnce(new Promise(() => {}));
    const first = checkAccess(client, wallet, draft.mint);
    await vi.waitFor(() => expect(wallet.signMessage).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(APPROVAL_WAIT.wholeMs);
    expect(await first).toBe("failed");
  } finally {
    vi.useRealTimers();
  }
  expect(await checkAccess(client, wallet, draft.mint, true)).toBe("approved");
  expect(wallet.signMessage).toHaveBeenCalledTimes(2);
});
it("says whether a check will ask the wallet", async () => {
  const { wallet, client } = setup();
  expect(signsForAccess(client, wallet, draft.mint)).toBe(true);
  await checkAccess(client, wallet, draft.mint);
  expect(signsForAccess(client, wallet, draft.mint)).toBe(false);
});
