import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { address } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserExitChain } from "../src/lib/exitChain";
import { collectorCryptTreeShape } from "../src/lib/standardTx";

const answer = (name: string) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../../programs/kasor/tests/fixtures/cnft/${name}.json`, import.meta.url)),
      "utf8",
    ),
  ).result;
const asset = answer("das_get_asset");
const CARD = address(asset.id);
const CUSTODY = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");

/** The app's RPC answering the DAS API from the fixtures, and nothing else. */
function serveDas(answers: Record<string, unknown>) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body));
    asked.push(method);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: answers[method] ?? null }));
  });
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

describe("the browser's Exits of a compressed Card", () => {
  it("read the leaf and its proof below the canopy from the DAS API, without the tree's account", async () => {
    const asked = serveDas({ getAsset: asset, getAssetProof: answer("das_get_asset_proof") });
    const card = await browserExitChain.compressedCard?.(CARD);
    expect(card).toMatchObject({ card: CARD, leaf: { nonce: 161n } });
    expect(card?.proof).toHaveLength(6);
    expect(asked.sort()).toEqual(["getAsset", "getAssetProof"]);
  });

  it("read a Card someone other than its Custody owns as lost, and a Card the API does not know as none", async () => {
    serveDas({ getAsset: asset, getAssetProof: answer("das_get_asset_proof") });
    expect(await browserExitChain.lostCompressedCard?.(CARD, CUSTODY)).toMatchObject({
      card: CARD,
      leafNow: { __kind: "Leaf", owner: asset.ownership.owner },
    });
    serveDas({});
    expect(await browserExitChain.compressedCard?.(CARD)).toBeNull();
  });

  it("take only Collector Crypt's tree, whose shape is known", async () => {
    await expect(collectorCryptTreeShape(CUSTODY)).rejects.toThrow(/not Collector Crypt's/);
  });
});
