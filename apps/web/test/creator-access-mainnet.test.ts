import { afterEach, expect, it, vi } from "vitest";
import { newDataClient } from "@/lib/data/client";
import { checkAccess, delegateWithSquads } from "@/lib/data/community";
import { chain } from "./helpers/chainOwnership";
import { setup } from "./helpers/creatorClient";
import { memo, squads, vaultChain } from "./helpers/squadsMemo";
import { address, ana, ben, draft } from "./helpers/tokenCreator";

// The browser's access check against a mainnet creator page server.
vi.mock("@/lib/config", async (original) => ({ ...(await original<object>()), NETWORK: "mainnet" }));
afterEach(() => {
  vi.unstubAllGlobals();
});

it("brings back a refusal's words, and remembers them across a reload", async () => {
  const { wallet, client } = setup(chain(() => address(ana)));
  const refused = await checkAccess(client, wallet, draft.mint);
  expect(refused).toEqual({
    reason: "not-controller",
    words: expect.stringMatching(/^Only the token's update authority /),
  });
  expect(await checkAccess(newDataClient(), wallet, draft.mint)).toEqual(refused);
});
it("is approved once the token's Squads vault names the wallet with a memo", async () => {
  const signature = "4".repeat(88);
  const { wallet, client } = setup(vaultChain({ [signature]: memo(address(ben), 7) }));
  expect(await checkAccess(client, wallet, draft.mint)).toMatchObject({
    reason: "multisig",
    vault: squads.vault,
  });
  const wrong = await delegateWithSquads(client, wallet, draft.mint, {
    multisig: squads.multisig,
    signature: "5".repeat(88),
  });
  expect(wrong).toMatchObject({ reason: "not-finalized", words: expect.stringContaining("finalized") });
  expect(await delegateWithSquads(client, wallet, draft.mint, { multisig: squads.multisig, signature })).toBe(
    "approved",
  );
  expect(await checkAccess(client, wallet, draft.mint)).toBe("approved");
});
