import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { address, signBytes } from "@solana/kit";
import type { Draft, Owned } from "../src/lib/tokenPack/community";
import { failed, localBase, localJson, localSigner, publicPage, splitOff } from "./split-local";

async function publish() {
  const base = localBase();
  const owner = await localSigner("OWNER_KEY_FILE");
  const wallet = owner.address;
  const mint = address(process.env.MINT ?? "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
  const packs = (process.env.PACKS ?? "pokemon_25")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  assert(packs.length, "PACKS must contain at least one Pack code");
  async function signed<T>(input: {
    action: "list" | "save" | "publish";
    id?: string;
    revision?: number;
    draft?: Draft;
    includeDrafts?: boolean;
  }) {
    const payload = JSON.stringify(input);
    const path = "/api/checkout/pages";
    const { message } = await localJson<{ message: string }>(path, { wallet, payload });
    const prefix = [
      "Kasor Token Pack v2",
      base,
      "devnet",
      wallet,
      input.action,
      input.id ?? "new",
      createHash("sha256").update(payload).digest("hex"),
      input.draft?.mint ?? "-",
      "",
    ].join("\n");
    assert(
      message?.startsWith(prefix),
      "Unexpected challenge. Check TOKEN_PACK_ORIGIN and NEXT_PUBLIC_NETWORK=devnet",
    );
    const signature = Buffer.from(
      await signBytes(owner.keyPair.privateKey, new TextEncoder().encode(message)),
    ).toString("base64");
    return localJson<T>(path, { wallet, payload, message, signature });
  }
  const { pages } = await signed<{ pages: { mint: string; owned?: Owned }[] }>({
    action: "list",
    includeDrafts: true,
  });
  const current = await publicPage(mint);
  const matches = pages.filter((p) => p.mint === mint);
  const old = current ? matches.find((p) => p.owned?.id === current.id)?.owned : matches[0]?.owned;
  assert(
    old || (!current && !matches.length),
    "This mint already has a page owned by another wallet or disabled. Check OWNER_KEY_FILE and the local page database.",
  );
  const draft: Draft = {
    ...(old?.draft ?? {
      mint,
      title: "Pack Split",
      intro: "",
      social: "",
      color: "#ffaa11",
      ground: "#101010",
      finish: "Classic",
      logo: "",
      background: "",
      wrapper: "",
      prefer: mint,
    }),
    packs,
    actions: { borrow: false, ripAgain: false, ...old?.draft.actions, split: true },
  };
  const saved = await signed<Owned>({ action: "save", id: old?.id, revision: old?.revision, draft });
  const live = await signed<Owned>({
    action: "publish",
    id: saved.id,
    revision: saved.revision,
    draft: saved.draft,
  });
  const page = await publicPage(mint);
  console.log({ id: live.id, revision: live.revision, actions: page?.draft.actions });
  assert(
    page?.id === live.id && page.revision === live.revision && page.draft.actions?.split === true,
    splitOff,
  );
}
await publish().catch(failed);
