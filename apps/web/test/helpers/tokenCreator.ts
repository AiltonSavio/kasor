import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getBase58Decoder } from "@solana/kit";
import { afterAll } from "vitest";
import { openCheckoutStore } from "@/server/checkout/store";
import { openCommunity } from "@/server/tokenPack/community";

const key = () => generateKeyPairSync("ed25519");
const ben = key(),
  ana = key();
const address = (pair: ReturnType<typeof key>) =>
  getBase58Decoder().decode(pair.publicKey.export({ format: "der", type: "spki" }).subarray(-32));
const draft = {
  mint: address(ana),
  packs: ["pokemon_25"],
  title: "Frogs",
  intro: "Welcome",
  color: "#aabbcc",
  ground: "#010203",
  finish: "Foil",
  logo: "",
  wrapper: "",
  background: "",
  social: "https://example.com",
  prefer: "",
};
const dir = mkdtempSync(join(tmpdir(), "creator-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function fixture(
  lending = false,
  rpc?: import("@/server/tokenVerdicts").Rpc,
  origins = ["https://kasor.test"],
) {
  let now = Date.UTC(2026, 11, 12);
  const store = openCheckoutStore({ file: ":memory:", network: "devnet" });
  const delivered = new Set<string>();
  const reserved = new Map<string, number>();
  /** Each owner's whole share by the operator's record, in USDC base units. */
  const earned = new Map<string, bigint>();
  /** Pages, owners and mints the operator switched off. */
  const blocked = new Set<string>();
  /** Tokens the payability check found cannot pay, by mint. */
  const unpayable = new Map<string, import("@/lib/tokenPack/community").Unpayable>();
  const file = join(dir, crypto.randomUUID());
  const service = openCommunity({
    lending,
    rpc,
    origins,
    file,
    network: rpc ? "mainnet" : "devnet",
    now: () => now,
    store,
    blocked: () => [...blocked],
    delivered: (id) =>
      delivered.has(id) ? { price: 25000000n, createdAt: reserved.get(id) ?? now } : undefined,
    earnedBy: async (owner) => earned.get(owner) ?? 0n,
    unpayable: (mint) => unpayable.get(mint),
  });
  const post = async (body: unknown, origin?: string) =>
    service.handle(
      new Request("https://kasor.test/api/checkout/pages", {
        method: "POST",
        body: JSON.stringify(body),
        headers: origin ? { origin } : {},
      }),
    );
  async function signed(input: object, who = ben, origin?: string) {
    const payload = JSON.stringify(input);
    const wallet = address(who);
    const { message } = await (await post({ wallet, payload }, origin)).json();
    return {
      wallet,
      payload,
      message,
      signature: sign(null, Buffer.from(message), who.privateKey).toString("base64"),
    };
  }
  return {
    file,

    post,
    signed,
    act: async (input: object, who = ben) => post(await signed(input, who)),
    service,
    advance: (ms = 3600000) => {
      now += ms;
    },
    store,
    now,
    delivered,
    reserved,
    earned,
    blocked,
    unpayable,
  };
}

export { address, ana, ben, draft, fixture };
export async function publishedForReset() {
  const { act, service } = fixture();
  const actions = { split: true, borrow: true, ripAgain: true };
  const { id, revision } = await (await act({ action: "publish", draft: { ...draft, actions } })).json();
  if (!service.current(draft.mint)) throw Error("Page did not publish");
  return {
    context: { mint: draft.mint, page: id, revision, source: "page", network: "devnet" } as const,
    reset: async () => {
      const result = await act({ action: "unpublish", id, revision });
      if (!result.ok || service.current(draft.mint)) throw Error("Page did not reset");
    },
  };
}
