import { expect, it } from "vitest";
import { chain } from "./helpers/chainOwnership";
import { memo, squads, vaultChain } from "./helpers/squadsMemo";
import { address, ana, ben, draft, fixture } from "./helpers/tokenCreator";

// The creator page route under the widened rule: a refusal says why, and a Squads vault names who manages the page.
const sig = (n: number) => `${n}`.repeat(88).slice(0, 88);

it("a refused wallet is told who may set up the token, on the signed check and the quick one", async () => {
  const owner = address(ben);
  const { act, service } = fixture(
    false,
    chain(() => owner),
  );
  const signed = await act({ action: "verify", mint: draft.mint }, ana);
  expect(signed.status).toBe(403);
  const body = await signed.json();
  expect(body).toMatchObject({ verified: false, refusal: { reason: "not-controller" } });
  expect(body.refusal.words).toBe(
    `Only the token's update authority ${owner.slice(0, 4)}…${owner.slice(-4)} can set up its page.`,
  );
  expect(body.error).toBe(body.refusal.words);
  const quick = await service.handle(
    new Request(`https://kasor.test/api/checkout/pages?wallet=${address(ana)}&mint=${draft.mint}`),
  );
  expect(await quick.json()).toEqual({ verified: false, refusal: body.refusal });
});

it("a Squads vault names the page's manager with a memo, and the newest memo wins", async () => {
  const memos: Record<string, unknown> = {
    [sig(1)]: memo(address(ben), 100),
    [sig(2)]: memo(address(ana), 99),
    [sig(3)]: memo(address(ana), 100),
    [sig(4)]: memo(address(ana), 101),
  };
  const { act, service } = fixture(false, vaultChain(memos));
  const before = await (await act({ action: "verify", mint: draft.mint })).json();
  expect(before.refusal).toMatchObject({ reason: "multisig", vault: squads.vault });
  const claim = (signature: string, who = ben) =>
    act({ action: "verify", mint: draft.mint, squads: { multisig: squads.multisig, signature } }, who);

  expect((await claim(sig(1))).status).toBe(200);
  expect(service.recordedOwner(undefined, draft.mint, address(ana))).toBe(address(ben));
  expect((await act({ action: "verify", mint: draft.mint })).status).toBe(200);
  expect((await act({ action: "publish", draft })).status).toBe(200);

  const older = await claim(sig(2), ana);
  expect(older.status).toBe(403);
  expect((await older.json()).refusal).toMatchObject({ reason: "older-memo", vault: squads.vault });
  const sameSlot = await claim(sig(3), ana);
  expect(sameSlot.status).toBe(403);
  expect((await sameSlot.json()).refusal).toMatchObject({ reason: "same-slot" });
  expect((await claim(sig(1), ana)).status).toBe(403);

  expect((await claim(sig(4), ana)).status).toBe(200);
  expect((await act({ action: "verify", mint: draft.mint }, ana)).status).toBe(200);
  expect((await act({ action: "verify", mint: draft.mint })).status).toBe(403);
});

it("a memo transaction Kasor cannot find is not read as a claim", async () => {
  const { act } = fixture(false, vaultChain({}));
  const answer = await act({
    action: "verify",
    mint: draft.mint,
    squads: { multisig: squads.multisig, signature: sig(5) },
  });
  expect(answer.status).toBe(403);
  expect((await answer.json()).refusal).toMatchObject({ reason: "not-finalized" });
});
