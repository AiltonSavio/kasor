// Ticket 61, live on devnet: a pack is paid through a running server and then nobody asks for it again. The server
// must forward the payment, see it on chain, open the pack and verify the delivery by itself.
//
//   BASE_URL=http://localhost:3154 WALLET_KEY_FILE=<throwaway devnet key file> pnpm exec tsx scripts/check-server-settle.ts [step]
//
// Steps: `pay` (default) reserves, signs, submits and follows the Purchase to its Card; `refuse` submits bytes the
// server never issued, and a pack after its cancel; `second-device` reserves on two browsers and approves the second
// only after the first Card was delivered. Each prints PASS or FAIL lines and exits 1 on a FAIL.
import { readFileSync } from "node:fs";
import {
  createKeyPairFromPrivateKeyBytes,
  getAddressFromPublicKey,
  getBase58Decoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";

const BASE = process.env.BASE_URL ?? "http://localhost:3154";
const keyFile = process.env.WALLET_KEY_FILE;
if (!keyFile) {
  console.error("WALLET_KEY_FILE must name a throwaway devnet key file");
  process.exit(2);
}
const raw = JSON.parse(readFileSync(keyFile, "utf8")) as number[];
const keyPair = await createKeyPairFromPrivateKeyBytes(Uint8Array.from(raw.slice(0, 32)));
const wallet = await getAddressFromPublicKey(keyPair.publicKey);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const check = (label: string, ok: boolean, detail: unknown = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${label} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
  if (!ok) process.exitCode = 1;
};

type View = {
  id: string;
  revision: number;
  hold?: string;
  payment: string;
  signature?: string;
  chain: { seen: string; error: boolean };
  card?: { address: string; name: string; final: boolean };
  locksWallet: boolean;
};

async function call(path: string, init?: RequestInit & { holder?: string }) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.holder ? { "x-kasor-holder": init.holder } : {}) },
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

async function sign(transaction: string): Promise<string> {
  const decoded = getTransactionDecoder().decode(new Uint8Array(Buffer.from(transaction, "base64")));
  const signed = await partiallySignTransaction([keyPair], decoded);
  return Buffer.from(new Uint8Array(getTransactionEncoder().encode(signed))).toString("base64");
}

/** A pack's payment signature: the fee payer's, present before the Player signs. */
function paymentSignature(transaction: string): string {
  const decoded = getTransactionDecoder().decode(new Uint8Array(Buffer.from(transaction, "base64")));
  const [first] = Object.values(decoded.signatures);
  return first ? getBase58Decoder().decode(first) : "";
}

async function cheapestPack() {
  const { body } = await call("/api/packs");
  const packs = (body.packs as { code: string; price: number }[]).slice().sort((a, b) => a.price - b.price);
  return packs;
}

let working: string | undefined = process.env.PACK;

/** Reserves the cheapest pack whose machine sells, and keeps to that pack for the rest of the run. */
type Reserved =
  | { pack: string; transaction: string; purchase: View }
  | { refused: { status: number; body: Record<string, unknown> } };

async function reserve(holder: string): Promise<Reserved> {
  const packs = await cheapestPack();
  for (const pack of working ? packs.filter((p) => p.code === working) : packs) {
    const r = await call("/api/cc/generatePack", {
      method: "POST",
      holder,
      body: JSON.stringify({
        playerAddress: wallet,
        packType: pack.code,
        price: String(pack.price * 1_000_000),
        network: "devnet",
        attempt: crypto.randomUUID(),
      }),
    });
    if (r.status === 200) {
      working = pack.code;
      return { pack: pack.code, transaction: r.body.transaction as string, purchase: r.body.purchase as View };
    }
    console.log(`     ${pack.code}: ${r.status} ${JSON.stringify(r.body).slice(0, 140)}`);
    if (r.status === 409) return { refused: r };
    if (r.status === 429) throw new Error("the server's reservation limit was reached; wait a minute");
  }
  throw new Error("no pack could be reserved");
}

const byId = async (id: string) => (await call(`/api/purchases/${id}?network=devnet`)).body.purchase as View;
const list = async () => (await call(`/api/purchases?wallet=${wallet}&network=devnet`)).body.purchases as View[];

async function follow(id: string, until: (v: View) => boolean, seconds: number, label: string) {
  const seen: string[] = [];
  const started = Date.now();
  for (let i = 0; i < seconds * 2; i++) {
    const v = await byId(id);
    const state = `${v.payment}/${v.chain.seen}${v.card ? (v.card.final ? "/delivered" : "/candidate") : ""}`;
    if (seen.at(-1) !== state) {
      seen.push(state);
      console.log(`     ${((Date.now() - started) / 1000).toFixed(1)} s  ${state}`);
    }
    if (until(v)) return v;
    await sleep(500);
  }
  check(label, false, `not reached in ${seconds} s; saw ${seen.join(" -> ")}`);
  return byId(id);
}

const steps: Record<string, () => Promise<void>> = {
  async pay() {
    console.log(`wallet ${wallet} against ${BASE}`);
    const r = await reserve("check-phone");
    if ("refused" in r) throw new Error("a purchase is already open for this wallet");
    check("reserved before the wallet is asked", r.purchase.payment === "unsigned" && r.purchase.hold === "live", r.pack);
    const again = await reserve("check-phone");
    check("a second tab of the same browser is refused", "refused" in again && again.refused.body.code === "HOLD_OPEN");

    const signed = await sign(r.transaction);
    const s = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: signed, network: "devnet" }),
    });
    check("the signed payment is accepted at once", s.status === 202, s.status);
    const replay = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: signed, network: "devnet" }),
    });
    check("a replay of the same bytes gets the same Purchase, not a refusal", replay.status === 200);
    const locked = await reserve("check-laptop");
    check(
      "another browser cannot start a purchase while this one is open",
      "refused" in locked && locked.refused.body.code === "PURCHASE_OPEN",
    );

    // from here nothing asks Collector Crypt on the Player's behalf: only the server can open the pack
    const done = await follow(r.purchase.id, (v) => v.card?.final === true, 120, "the server delivered the Card");
    check("the server opened the pack and verified the delivery", done.card?.final === true, done.card);
    check("the payment is final", done.payment === "paid" && done.chain.seen === "finalized", done.signature);
    check("the wallet lock is released", done.locksWallet === false);
    const listed = (await list()).find((p) => p.id === r.purchase.id);
    check("the wallet's list shows that Card", listed?.card?.address === done.card?.address, listed?.card?.address);
  },

  /** Pays and stops: with the opener switched off the server must hold a paid, unopened pack and nothing more. */
  async "pay-only"() {
    const r = await reserve("check-phone");
    if ("refused" in r) throw new Error("a purchase is already open for this wallet");
    const s = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: await sign(r.transaction), network: "devnet" }),
    });
    check("the signed payment is accepted", s.status === 202);
    const paid = await follow(r.purchase.id, (v) => v.payment === "paid", 90, "the payment is final");
    await sleep(15_000);
    const still = await byId(r.purchase.id);
    check("paid, and no Card while the opener is off", still.payment === "paid" && !still.card && still.locksWallet, paid.signature);
    console.log(`PURCHASE ${r.purchase.id}`);
  },

  /** With no browser and nothing asking: the Purchase named on the command line must reach its Card. */
  async "await-card"() {
    const id = process.argv[3] ?? "";
    const before = await byId(id);
    check("the Purchase survived the restart", before?.payment === "paid", before?.payment);
    const done = await follow(id, (v) => v.card?.final === true, 120, "the server delivered the Card");
    check("the server opened the pack with no browser", done.card?.final === true, done.card?.address);
    console.log(`CARD ${done.card?.address}`);
  },

  /**
   * For a server started with PURCHASE_FORWARD=off: the signed payment is accepted and never sent, so it can only
   * expire. The server must prove that from finalized blocks before it says nothing was paid.
   */
  async expire() {
    const r = await reserve("check-phone");
    if ("refused" in r) throw new Error("a purchase is already open for this wallet");
    const started = Date.now();
    const s = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: await sign(r.transaction), network: "devnet" }),
    });
    check("the signed payment is accepted", s.status === 202);
    await sleep(20_000);
    const held = await byId(r.purchase.id);
    check("it is not called unpaid while it could still land", held.payment === "accepted" && held.locksWallet, held.chain.seen);
    const done = await follow(r.purchase.id, (v) => v.payment !== "accepted", 420, "the server reached a verdict");
    check("the server proved the payment expired", done.payment === "expired", `${Math.round((Date.now() - started) / 1000)} s after acceptance`);
    check("the wallet lock is released", done.locksWallet === false);
    const next = await reserve("check-phone");
    check("Rip is available again", !("refused" in next));
    if (!("refused" in next)) {
      await call("/api/purchases/cancel", {
        method: "POST",
        holder: "check-phone",
        body: JSON.stringify({ id: next.purchase.id, network: "devnet" }),
      });
    }
  },

  /**
   * For a server started with PURCHASE_FORWARD=off, which stands for a server killed between accepting a payment and
   * its first forward: the payment is accepted, nothing is sent, and the Purchase is named for `await-expired`.
   */
  async "accept-only"() {
    const r = await reserve("check-phone");
    if ("refused" in r) throw new Error("a purchase is already open for this wallet");
    const s = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: await sign(r.transaction), network: "devnet" }),
    });
    check("the signed payment is accepted", s.status === 202);
    await sleep(8000);
    const held = await byId(r.purchase.id);
    check("accepted, and not seen on chain: nothing was sent", held.payment === "accepted" && held.chain.seen === "none", held.signature);
    console.log(`PURCHASE ${r.purchase.id} ${held.signature} at ${new Date().toISOString()}`);
  },

  /** After the restart: the payment's bytes are dead. The server must prove that, and the chain must not have it. */
  async "await-expired"() {
    const id = process.argv[3] ?? "";
    const before = await byId(id);
    check("the accepted payment survived the restart", before?.payment === "accepted" && before.locksWallet, before?.payment);
    const done = await follow(id, (v) => v.payment !== "accepted", 420, "the server reached a verdict");
    check("the server proved the payment expired", done.payment === "expired", done.payment);
    check("the wallet lock is released", done.locksWallet === false);
    const rpc = await fetch("https://api.devnet.solana.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getSignatureStatuses",
        params: [[done.signature], { searchTransactionHistory: true }],
      }),
    });
    const status = ((await rpc.json()) as { result: { value: unknown[] } }).result.value[0];
    check("the chain has no such payment (asked of the public RPC, not the server's)", status === null, JSON.stringify(status));
    const next = await reserve("check-phone");
    check("Rip is available again", !("refused" in next));
    if (!("refused" in next)) {
      await call("/api/purchases/cancel", {
        method: "POST",
        holder: "check-phone",
        body: JSON.stringify({ id: next.purchase.id, network: "devnet" }),
      });
    }
  },

  async refuse() {
    const stray = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: Buffer.from("not a transaction").toString("base64"), network: "devnet" }),
    });
    check("bytes that are not a transaction are refused", stray.status === 400, stray.body.code);
    const open = await call("/api/cc/openPack", { method: "POST", body: JSON.stringify({ memo: "cc-x" }) });
    check("openPack is not reachable from a browser", open.status === 404);

    const r = await reserve("check-phone");
    if ("refused" in r) throw new Error("a purchase is already open for this wallet");
    const signed = await sign(r.transaction);
    const cancelled = await call("/api/purchases/cancel", {
      method: "POST",
      holder: "check-phone",
      body: JSON.stringify({ id: r.purchase.id, network: "devnet" }),
    });
    check("the browser that reserved can cancel", cancelled.status === 200);
    const late = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: signed, network: "devnet" }),
    });
    check("a pack submitted after its cancel is not sent", late.status === 409 && late.body.code === "HOLD_OVER", late.body.error);
    await sleep(8000);
    const after = await byId(r.purchase.id);
    check("and nothing was paid for it", after.payment === "unsigned" && after.chain.seen === "none", after.payment);
    const next = await reserve("check-phone");
    check("Rip is available again", !("refused" in next));
    if (!("refused" in next)) {
      await call("/api/purchases/cancel", {
        method: "POST",
        holder: "check-phone",
        body: JSON.stringify({ id: next.purchase.id, network: "devnet" }),
      });
    }
  },

  async "second-device"() {
    const laptop = await reserve("check-laptop");
    const phone = await reserve("check-phone");
    let seenValidAt: number | undefined;
    if ("refused" in laptop || "refused" in phone) {
      // leave no Hold behind: the next run would be refused by it for two minutes
      for (const [held, holder] of [
        [laptop, "check-laptop"],
        [phone, "check-phone"],
      ] as const) {
        if ("refused" in held) continue;
        await call("/api/purchases/cancel", {
          method: "POST",
          holder,
          body: JSON.stringify({ id: held.purchase.id, network: "devnet" }),
        });
      }
      throw new Error("a purchase is already open for this wallet");
    }
    const laptopHash = getCompiledTransactionMessageDecoder().decode(
      getTransactionDecoder().decode(new Uint8Array(Buffer.from(laptop.transaction, "base64"))).messageBytes,
    ).lifetimeToken;
    // "Not valid" from a node that has not yet seen the hash proves nothing. So: first see it valid at some finalized
    // slot, then see it not valid at a later one. Only then is it dead, and the status read below is taken after that.
    const validity = async () => {
      const res = await fetch("https://api.devnet.solana.com", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "isBlockhashValid", params: [laptopHash, { commitment: "finalized" }] }),
      });
      return ((await res.json()) as { result?: { context: { slot: number }; value: boolean } }).result;
    };
    // seen valid on the finalized chain before anything else happens, so a slow delivery cannot use up the window
    for (let i = 0; i < 10 && seenValidAt === undefined; i++) {
      const v = await validity().catch(() => undefined);
      if (v?.value === true) seenValidAt = v.context.slot;
      else await sleep(2000);
    }
    const s = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: await sign(phone.transaction), network: "devnet" }),
    });
    check("the phone's payment is accepted", s.status === 202);
    await follow(phone.purchase.id, (v) => v.card?.final === true, 120, "the phone's Card was delivered");
    const late = await call("/api/cc/submitTransaction", {
      method: "POST",
      body: JSON.stringify({ signedTransaction: await sign(laptop.transaction), network: "devnet" }),
    });
    check(
      "the laptop's approval, given after the phone's Card arrived, is not sent",
      late.status === 409 && late.body.code === "HOLD_OVER",
      `${late.body.code}: ${late.body.error}`,
    );
    await sleep(10_000);
    const after = await byId(laptop.purchase.id);
    check("the laptop's Purchase holds no payment", after.payment === "unsigned" && after.chain.seen === "none", after.payment);
    // and the chain itself, asked of the public RPC rather than the server's, once the laptop's bytes can no longer land
    // (a pack transaction lives about a minute): the phone's payment is there, the laptop's is not
    let dead = false;
    let deadAt = 0;
    for (let i = 0; i < 90 && !dead; i++) {
      const v = await validity().catch(() => undefined);
      if (v?.value === true) seenValidAt = Math.max(seenValidAt ?? 0, v.context.slot);
      if (v?.value === false && seenValidAt !== undefined && v.context.slot > seenValidAt) {
        dead = true;
        deadAt = v.context.slot;
      }
      if (!dead) await sleep(4000);
    }
    check("the laptop's blockhash was seen valid and then dead on the finalized chain", dead, `valid at slot ${seenValidAt}`);
    const paidView = await byId(phone.purchase.id);
    const rpc = await fetch("https://api.devnet.solana.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getSignatureStatuses",
        params: [[paidView.signature, paymentSignature(laptop.transaction)], { searchTransactionHistory: true }],
      }),
    });
    const statuses = ((await rpc.json()) as { result: { context: { slot: number }; value: ({ err: unknown } | null)[] } }).result;
    const [phoneStatus, laptopStatus] = statuses.value;
    check(
      "the status read is at least as recent as the slot where the blockhash was dead",
      statuses.context.slot >= deadAt,
      `${statuses.context.slot} >= ${deadAt}`,
    );
    check(
      "exactly one payment is on chain",
      phoneStatus !== null && phoneStatus?.err === null && laptopStatus === null,
      JSON.stringify({ phone: phoneStatus !== null, laptop: laptopStatus }),
    );
  },
};

const step = process.argv[2] ?? "pay";
const run = steps[step];
if (!run) {
  console.error(`usage: check-server-settle.ts ${Object.keys(steps).join("|")}`);
  process.exit(2);
}
await run();
