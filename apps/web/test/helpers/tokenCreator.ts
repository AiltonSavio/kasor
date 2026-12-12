import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
function fixture(onEligibility?: () => void, lending = false) {
  let now = Date.UTC(2026, 11, 12);
  const store = openCheckoutStore({ file: ":memory:", network: "devnet" });
  const delivered = new Set<string>();
  const reserved = new Map<string, number>();
  let eligible = ["pokemon_25"];
  const authorityFile = join(dir, crypto.randomUUID());
  const grant = {
    origin: "https://kasor.test",
    network: "devnet",
    mint: draft.mint,
    wallet: address(ben),
    issued: now,
    expires: now + 7200000,
    decision: crypto.randomUUID(),
    status: "approved",
  };
  const review = (...rows: object[]) => writeFileSync(authorityFile, JSON.stringify(rows));
  review(grant);
  const file = join(dir, crypto.randomUUID());
  const service = openCommunity({
    lending,
    authorityFile,
    origin: "https://kasor.test",
    file,
    network: "devnet",
    now: () => now,
    eligible: async () => {
      onEligibility?.();
      return eligible;
    },
    store,
    delivered: (id) =>
      delivered.has(id) ? { price: 25000000n, createdAt: reserved.get(id) ?? now } : undefined,
  });
  const post = async (body: unknown) =>
    service.handle(
      new Request("https://kasor.test/api/checkout/pages", { method: "POST", body: JSON.stringify(body) }),
    );
  async function signed(input: object, who = ben) {
    const payload = JSON.stringify(input);
    const wallet = address(who);
    const { message } = await (await post({ wallet, payload })).json();
    return {
      wallet,
      payload,
      message,
      signature: sign(null, Buffer.from(message), who.privateKey).toString("base64"),
    };
  }
  return {
    file,
    grant,
    review,
    post,
    signed,
    act: async (input: object, who = ben) => post(await signed(input, who)),
    service,
    advance: () => {
      now += 3600000;
    },
    store,
    now,
    delivered,
    reserved,
    stop: () => {
      eligible = [];
    },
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
