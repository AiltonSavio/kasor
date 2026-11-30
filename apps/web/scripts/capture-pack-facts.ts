// Ticket 61: what Collector Crypt and the RPC really do, captured on devnet before the server settlement is built.
//
//   FUNDER_KEY_FILE=<key file with devnet SOL> pnpm exec tsx scripts/capture-pack-facts.ts <step> [...]
//
// Steps: fund, e5b-start, e1, e3, e3c, e3d, e4, e5a, e5b-check, e6, e7, e2 [signature...]. Each writes
// `<FACTS_DIR>/<step>.json` with the raw answers. One throwaway wallet is made by `fund` and reused by the others.
// Devnet only: the script refuses any other cluster.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  createKeyPairFromPrivateKeyBytes,
  getAddressFromPublicKey,
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
} from "@solana/kit";
import { NETWORKS, PACK_TYPES } from "../src/lib/config";
import { DEFAULT_DRIP } from "../src/server/drip";
import { createDripChain } from "../src/server/drip-chain";
import { saveKeyFile } from "./e2e-keys";

const RPC = process.env.RPC_URL ?? NETWORKS.devnet.rpc;
const CC = NETWORKS.devnet.ccApi;
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const DIR = process.env.FACTS_DIR ?? join(homedir(), ".local/state/kasor/pack-facts");
const STATE = join(DIR, "state.json");
mkdirSync(DIR, { recursive: true });

type Json = Record<string, unknown>;
type State = { keyFile?: string; wallet?: string; packs: Record<string, Json> };
const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { packs: {} };
const saveState = () => writeFileSync(STATE, JSON.stringify(state, null, 1));
const save = (name: string, data: unknown) => {
  writeFileSync(join(DIR, `${name}.json`), JSON.stringify(data, null, 1));
  console.log(`wrote ${join(DIR, `${name}.json`)}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const b58 = getBase58Decoder();
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const unb64 = (text: string) => new Uint8Array(getBase64Encoder().encode(text));

let rpcCalls = 0;
let rpcBytes = 0;
async function rpc<T = unknown>(method: string, params: unknown[] = []): Promise<{ result?: T; error?: Json }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    rpcCalls++;
    if (res.status === 429 && attempt < 8) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    rpcBytes += text.length;
    try {
      return JSON.parse(text) as { result?: T; error?: Json };
    } catch {
      return { error: { http: res.status, body: text.slice(0, 200) } };
    }
  }
}

async function cc(endpoint: string, body: unknown, signal?: AbortSignal) {
  const started = Date.now();
  try {
    const res = await fetch(`${CC}/api/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const text = await res.text();
    let json: unknown = text;
    try {
      json = JSON.parse(text);
    } catch {}
    return {
      status: res.status,
      ms: Date.now() - started,
      retryAfter: res.headers.get("retry-after"),
      rateHeaders: Object.fromEntries([...res.headers].filter(([k]) => /rate|limit/i.test(k))),
      body: json,
    };
  } catch (error) {
    return { status: 0, ms: Date.now() - started, threw: String(error) };
  }
}

/** openPack's answer without the Card's long metadata. */
function trimOpen(answer: Awaited<ReturnType<typeof cc>>) {
  const body = (answer as { body?: Json }).body;
  if (!body || typeof body !== "object") return answer;
  const nft = body.nftWon as Json | undefined;
  return { ...answer, body: { ...body, nftWon: nft ? { id: nft.id, keys: Object.keys(nft) } : undefined } };
}

function decode(transactionBase64: string) {
  const bytes = unb64(transactionBase64);
  const tx = getTransactionDecoder().decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version !== "legacy" && message.version !== 0) throw new Error(`message version ${message.version}`);
  const accounts = message.staticAccounts as readonly string[];
  const lookups = "addressTableLookups" in message ? message.addressTableLookups : [];
  return {
    bytes: bytes.length,
    version: message.version,
    header: message.header,
    signers: Object.entries(tx.signatures).map(([who, sig]) => [who, sig ? b58.decode(sig) : null]),
    blockhash: message.lifetimeToken,
    accounts,
    lookups,
    instructions: message.instructions.map((ix) => ({
      program: accounts[ix.programAddressIndex],
      accounts: (ix.accountIndices ?? []).map((i) => accounts[i]),
      dataHex: Buffer.from(ix.data ?? new Uint8Array()).toString("hex"),
      dataText: Buffer.from(ix.data ?? new Uint8Array()).toString("utf8").replace(/[^\x20-\x7e]/g, "."),
    })),
    messageHash: createHash("sha256").update(new Uint8Array(tx.messageBytes)).digest("hex"),
  };
}

async function wallet() {
  if (!state.keyFile || !state.wallet) throw new Error("run the `fund` step first");
  const raw = JSON.parse(readFileSync(state.keyFile, "utf8")) as number[];
  const keyPair = await createKeyPairFromPrivateKeyBytes(Uint8Array.from(raw.slice(0, 32)));
  return {
    address: state.wallet,
    async sign(transactionBase64: string): Promise<string> {
      const signed = await partiallySignTransaction([keyPair], getTransactionDecoder().decode(unb64(transactionBase64)));
      return b64(new Uint8Array(getTransactionEncoder().encode(signed)));
    },
  };
}

async function generate(packType: string, player: string) {
  const at = Date.now();
  const answer = await cc("generatePack", { playerAddress: player, packType, turbo: false });
  const tip = await rpc<number>("getSlot", [{ commitment: "confirmed" }]);
  const body = answer.body as { memo?: string; transaction?: string } | undefined;
  return {
    at,
    packType,
    answer,
    tipSlot: tip.result,
    memo: body?.memo,
    transaction: body?.transaction,
    decoded: body?.transaction ? decode(body.transaction) : undefined,
  };
}

/** The first pack type whose machine sells. */
async function generateAny(player: string) {
  for (const packType of PACK_TYPES) {
    const g = await generate(packType, player);
    if (g.transaction && g.memo) return g as typeof g & { memo: string; transaction: string };
    console.log(`${packType}: no pack (${JSON.stringify(g.answer.body).slice(0, 120)})`);
  }
  throw new Error("no machine sells a pack");
}

async function status(signature: string) {
  const r = await rpc<{ context: { slot: number }; value: (Json | null)[] }>("getSignatureStatuses", [
    [signature],
    { searchTransactionHistory: true },
  ]);
  return { context: r.result?.context.slot, value: r.result?.value[0] ?? null, error: r.error };
}

async function waitFinal(signature: string, seconds = 90) {
  const seen: unknown[] = [];
  for (let i = 0; i < seconds; i++) {
    const s = await status(signature);
    const v = s.value as { confirmationStatus?: string; err?: unknown } | null;
    if (v && seen.at(-1) !== v.confirmationStatus) seen.push(v.confirmationStatus);
    if (v?.confirmationStatus === "finalized") return { finalized: true, err: v.err ?? null, seen, seconds: i };
    await sleep(1000);
  }
  return { finalized: false, seen, seconds };
}

/** Core asset: byte 0 is the key, bytes 1..33 the owner. Anything else is returned raw. */
async function cardOwner(card: string) {
  const r = await rpc<{ value: { owner: string; data: [string, string] } | null }>("getAccountInfo", [
    card,
    { encoding: "base64", commitment: "finalized" },
  ]);
  const account = r.result?.value;
  if (!account) return { exists: false };
  const data = unb64(account.data[0]);
  return {
    exists: true,
    program: account.owner,
    coreOwner: account.owner.startsWith("CoRE") ? b58.decode(data.slice(1, 33)) : undefined,
  };
}

const steps: Record<string, (args: string[]) => Promise<void>> = {
  async fund() {
    const funderKeyFile = process.env.FUNDER_KEY_FILE;
    if (!funderKeyFile) throw new Error("FUNDER_KEY_FILE must name a key file");
    const seed = crypto.getRandomValues(new Uint8Array(32));
    const keyPair = await createKeyPairFromPrivateKeyBytes(seed, true);
    const address = await getAddressFromPublicKey(keyPair.publicKey);
    const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
    state.keyFile = saveKeyFile(
      process.env.E2E_KEY_DIR ?? join(homedir(), ".local/state/kasor/e2e-keys"),
      address,
      seed,
      publicKey,
    );
    state.wallet = address;
    saveState();
    const signature = await createDripChain({ rpcUrl: RPC, funderKeyFile }).send(address, {
      ...DEFAULT_DRIP,
      usdc: 400n,
    });
    save("fund", { wallet: address, signature });
  },

  /** Pay a pack and leave it unopened: the refund (F5) is looked for by `e5b-check` 2 h 20 min later. */
  async "e5b-start"() {
    const w = await wallet();
    const g = await generateAny(w.address);
    const signed = await w.sign(g.transaction);
    const submit = await cc("submitTransaction", { signedTransaction: signed });
    const signature = g.decoded?.signers[0]?.[1] as string;
    const final = await waitFinal(signature);
    state.packs.e5b = { memo: g.memo, signature, packType: g.packType, paidAt: Date.now() };
    saveState();
    save("e5b-start", { generated: g, submit, final, note: "not opened on purpose" });
  },

  async "e5b-check"() {
    const w = await wallet();
    const pack = state.packs.e5b as { memo: string; signature: string; paidAt: number };
    const minutes = (Date.now() - pack.paidAt) / 60_000;
    const { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } = await import("@solana-program/token");
    const { address } = await import("@solana/kit");
    const [token] = await findAssociatedTokenPda({
      owner: address(w.address),
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: address(NETWORKS.devnet.usdcMint),
    });
    const before = await rpc<Json[]>("getSignaturesForAddress", [token, { limit: 40 }]);
    const balanceBefore = await rpc("getTokenAccountBalance", [token]);
    const transfers = [];
    for (const entry of (before.result ?? []).filter((e) => Number(e.blockTime) * 1000 > pack.paidAt)) {
      const tx = await rpc<Json>("getTransaction", [
        entry.signature,
        { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "finalized" },
      ]);
      transfers.push({ entry, tx: tx.result });
    }
    const open = process.argv.includes("--no-open") ? "skipped" : trimOpen(await cc("openPack", { memo: pack.memo }));
    await sleep(20_000);
    const balanceAfter = await rpc("getTokenAccountBalance", [token]);
    save(`e5b-check-${Math.round(minutes)}min`, { minutes, token, balanceBefore, transfers, open, balanceAfter });
  },

  /** The serialized pack transaction, twice per pack type, and how far behind the tip its blockhash's block is. */
  async e1() {
    const w = await wallet();
    const out = [];
    for (const round of [0, 1]) {
      for (const packType of PACK_TYPES) {
        const g = await generate(packType, w.address);
        let origin: Json | undefined;
        if (g.decoded && typeof g.tipSlot === "number") {
          for (let slot = g.tipSlot + 4; slot > g.tipSlot - 200 && !origin; slot--) {
            const block = await rpc<{ blockhash: string; blockHeight: number; parentSlot: number }>("getBlock", [
              slot,
              { commitment: "confirmed", transactionDetails: "none", rewards: false, maxSupportedTransactionVersion: 0 },
            ]);
            if (block.result?.blockhash === g.decoded.blockhash) {
              origin = { slot, height: block.result.blockHeight, slotsBehindTip: g.tipSlot - slot };
            }
            await sleep(120);
          }
        }
        const valid = g.decoded
          ? {
              processed: await rpc("isBlockhashValid", [g.decoded.blockhash, { commitment: "processed" }]),
              confirmed: await rpc("isBlockhashValid", [g.decoded.blockhash, { commitment: "confirmed" }]),
              finalized: await rpc("isBlockhashValid", [g.decoded.blockhash, { commitment: "finalized" }]),
            }
          : undefined;
        out.push({ round, ...g, origin: origin ?? "not found within 200 slots", valid });
        console.log(packType, round, g.answer.status, g.decoded?.version, origin);
      }
      if (round === 0) await sleep(60_000);
    }
    const machines = await (await fetch(`${CC}/api/machines`)).json();
    save("e1", {
      wallet: w.address,
      packs: out,
      machinePrices: (machines.machines as Json[])
        .filter((m) => PACK_TYPES.includes(String(m.code)))
        .map((m) => ({ code: m.code, price: m.price })),
    });
    const firstUnpaid = out.find((p) => p.memo && p.decoded);
    if (firstUnpaid) {
      state.packs.e1 = { memo: firstUnpaid.memo, blockhash: firstUnpaid.decoded?.blockhash, origin: firstUnpaid.origin };
      state.packs.e1signature = { signature: firstUnpaid.decoded?.signers[0]?.[1] };
      saveState();
    }
  },

  /** (a) two first opens at the same instant; (b) a first open aborted after 100 ms, then asked again. */
  async e3() {
    const w = await wallet();
    const pay = async () => {
      const g = await generateAny(w.address);
      const submit = await cc("submitTransaction", { signedTransaction: await w.sign(g.transaction) });
      const signature = g.decoded?.signers[0]?.[1] as string;
      return { memo: g.memo, packType: g.packType, signature, submit, final: await waitFinal(signature) };
    };
    const a = await pay();
    const both = await Promise.all([cc("openPack", { memo: a.memo }), cc("openPack", { memo: a.memo })]);
    const retries = [];
    for (let i = 0; i < 20; i++) {
      const again = await cc("openPack", { memo: a.memo });
      retries.push(trimOpen(again));
      if ((again.body as Json | undefined)?.success === true) break;
      await sleep(1500);
    }
    const cardsA = [...both, ...retries.map((r) => r as typeof both[0])]
      .map((r) => (r.body as Json | undefined)?.nft_address)
      .filter((x): x is string => typeof x === "string");
    const ownersA = Object.fromEntries(
      await Promise.all([...new Set(cardsA)].map(async (card) => [card, await cardOwner(card)] as const)),
    );
    state.packs.e3a = { ...a, paidAt: Date.now(), cards: [...new Set(cardsA)] };
    saveState();

    const b = await pay();
    const aborted = await cc("openPack", { memo: b.memo }, AbortSignal.timeout(100));
    await sleep(5000);
    const afterAbort = [];
    for (let i = 0; i < 20; i++) {
      const again = await cc("openPack", { memo: b.memo });
      afterAbort.push(trimOpen(again));
      if ((again.body as Json | undefined)?.success === true) break;
      await sleep(1500);
    }
    state.packs.e3b = { ...b, paidAt: Date.now() };
    saveState();
    save("e3", {
      a: { pay: a, simultaneous: both.map(trimOpen), retries, owners: ownersA, wallet: w.address },
      b: { pay: b, aborted, afterAbort },
    });
  },

  /** A repeat of `openPack` for a pack opened earlier (run at 10 minutes and at 3 hours). */
  async e3c() {
    const pack = state.packs.e3a as { memo: string; paidAt: number };
    const minutes = Math.round((Date.now() - pack.paidAt) / 60_000);
    save(`e3c-${minutes}min`, { minutes, answer: trimOpen(await cc("openPack", { memo: pack.memo })) });
  },

  /** `openPack` for an unpaid memo every 1.5 s for 3 minutes: any rate limit? */
  async e3d() {
    const pack = state.packs.e1 as { memo: string };
    const answers = [];
    for (let i = 0; i < 120; i++) {
      const a = await cc("openPack", { memo: pack.memo });
      answers.push({ i, status: a.status, ms: a.ms, retryAfter: a.retryAfter, rateHeaders: a.rateHeaders, body: a.body });
      await sleep(1500);
    }
    const counts: Record<string, number> = {};
    for (const a of answers) counts[String(a.status)] = (counts[String(a.status)] ?? 0) + 1;
    save("e3d", { counts, first: answers[0], last: answers.at(-1), not200: answers.filter((a) => a.status !== 200).slice(0, 5) });
  },

  /** A pack paid by a plain RPC send; a submit of bytes that already landed; one transaction submitted twice at once. */
  async e4() {
    const w = await wallet();
    const g = await generateAny(w.address);
    const signed = await w.sign(g.transaction);
    const signature = g.decoded?.signers[0]?.[1] as string;
    const sent = await rpc("sendTransaction", [signed, { encoding: "base64" }]);
    const final = await waitFinal(signature);
    const opens = [];
    for (let i = 0; i < 60; i++) {
      const a = await cc("openPack", { memo: g.memo });
      opens.push({ i, ...trimOpen(a) });
      if ((a.body as Json | undefined)?.success === true) break;
      await sleep(2000);
    }
    const submitAfterLanded = await cc("submitTransaction", { signedTransaction: signed });

    const g2 = await generateAny(w.address);
    const signed2 = await w.sign(g2.transaction);
    const twice = await Promise.all([
      cc("submitTransaction", { signedTransaction: signed2 }),
      cc("submitTransaction", { signedTransaction: signed2 }),
    ]);
    const signature2 = g2.decoded?.signers[0]?.[1] as string;
    const final2 = await waitFinal(signature2);
    const open2 = [];
    for (let i = 0; i < 20; i++) {
      const a = await cc("openPack", { memo: g2.memo });
      open2.push(trimOpen(a));
      if ((a.body as Json | undefined)?.success === true) break;
      await sleep(1500);
    }
    save("e4", {
      direct: { memo: g.memo, signature, sent, final, opens: [opens[0], opens.at(-1)], openTries: opens.length, submitAfterLanded },
      twice: { memo: g2.memo, signature: signature2, twice, final: final2, open: open2.at(-1) },
    });
  },

  /** A signed pack that is never sent: what Collector Crypt says once its blockhash is dead. */
  async e5a() {
    const w = await wallet();
    const g = await generateAny(w.address);
    const signed = await w.sign(g.transaction);
    const signature = g.decoded?.signers[0]?.[1] as string;
    const openWhileLive = await cc("openPack", { memo: g.memo });
    let dead: unknown;
    const validity: { s: number; slot?: number; valid?: boolean }[] = [];
    for (let i = 0; i < 100; i++) {
      const v = await rpc<{ context: { slot: number }; value: boolean }>("isBlockhashValid", [
        g.decoded?.blockhash,
        { commitment: "finalized" },
      ]);
      validity.push({ s: i * 3, slot: v.result?.context.slot, valid: v.result?.value });
      if (i > 10 && v.result?.value === false) {
        dead = v.result;
        break;
      }
      await sleep(3000);
    }
    const openAfterDead = await cc("openPack", { memo: g.memo });
    const submitAfterDead = await cc("submitTransaction", { signedTransaction: signed });
    const statusAfter = await status(signature);
    state.packs.e5a = { memo: g.memo, signature, blockhash: g.decoded?.blockhash, tipSlot: g.tipSlot };
    saveState();
    save("e5a", {
      memo: g.memo,
      signature,
      openWhileLive,
      validity: [validity[0], ...validity.filter((v, i) => i > 0 && v.valid !== validity[i - 1]?.valid), validity.at(-1)],
      dead,
      openAfterDead,
      submitAfterDead,
      statusAfter,
    });
  },

  /** The whole Expiry proof for the never-sent payment of e5a: origin block, then 161 linked blocks with signatures. */
  async e6() {
    const pack = state.packs.e5a as { signature: string; blockhash: string; tipSlot: number };
    const genesis = await rpc<string>("getGenesisHash");
    if (genesis.result !== DEVNET_GENESIS) throw new Error(`not devnet: ${genesis.result}`);
    rpcCalls = 0;
    rpcBytes = 0;
    const started = Date.now();
    type Block = { blockhash: string; previousBlockhash: string; blockHeight: number; parentSlot: number; signatures?: string[] };
    const errors: Record<string, number> = {};
    const getBlock = async (slot: number, details: "none" | "signatures") => {
      const r = await rpc<Block>("getBlock", [
        slot,
        { commitment: "finalized", transactionDetails: details, rewards: false, maxSupportedTransactionVersion: 0 },
      ]);
      if (r.error) errors[`${r.error.code}: ${String(r.error.message).replace(/\d+/g, "N")}`] = (errors[String(r.error.code)] ?? 0) + 1;
      return r.result;
    };
    let origin: (Block & { slot: number }) | undefined;
    let searched = 0;
    for (let slot = pack.tipSlot + 4; slot > pack.tipSlot - 400 && !origin; slot--) {
      const block = await getBlock(slot, "none");
      searched++;
      if (block?.blockhash === pack.blockhash) origin = { ...block, slot };
    }
    const searchMs = Date.now() - started;
    const searchCalls = rpcCalls;
    let result: Json = { origin: "not found" };
    if (origin) {
      const ranges = [];
      const list: number[] = [];
      let from = origin.slot + 1;
      while (list.length < 161) {
        const r = await rpc<number[]>("getBlocks", [from, from + 250, { commitment: "finalized" }]);
        ranges.push({ from, count: r.result?.length, error: r.error });
        if (!r.result?.length) break;
        list.push(...r.result);
        from = (r.result.at(-1) as number) + 1;
      }
      let previous: Block & { slot: number } = origin;
      let linked = 0;
      let found: number | undefined;
      let signatures = 0;
      let broken: Json | undefined;
      for (const slot of list.slice(0, 161)) {
        const block = await getBlock(slot, "signatures");
        if (!block) {
          broken = { slot, why: "block not returned" };
          break;
        }
        if (block.previousBlockhash !== previous.blockhash || block.blockHeight !== previous.blockHeight + 1) {
          broken = { slot, why: "link", previous: previous.slot, parentSlot: block.parentSlot };
          break;
        }
        signatures += block.signatures?.length ?? 0;
        if (block.signatures?.includes(pack.signature)) found = slot;
        previous = { ...block, slot };
        linked++;
      }
      result = {
        origin: { slot: origin.slot, height: origin.blockHeight, slotsBehindTip: pack.tipSlot - origin.slot },
        ranges,
        linked,
        lastHeight: previous.blockHeight,
        reachedHeight161: previous.blockHeight >= origin.blockHeight + 161,
        signaturesRead: signatures,
        signatureFoundInSlot: found ?? null,
        broken: broken ?? null,
      };
    }
    const many = await rpc<{ value: unknown[] }>("getSignatureStatuses", [
      Array.from({ length: 256 }, () => pack.signature),
      { searchTransactionHistory: true },
    ]);
    const tooMany = await rpc("getSignatureStatuses", [Array.from({ length: 257 }, () => pack.signature)]);
    save(`e6${process.env.FACTS_RPC_LABEL ? `-${process.env.FACTS_RPC_LABEL}` : ""}`, {
      rpc: process.env.FACTS_RPC_LABEL ?? new URL(RPC).host,
      searched,
      searchMs,
      searchCalls,
      totalMs: Date.now() - started,
      rpcCalls,
      rpcBytes,
      errors,
      result,
      statuses256: many.result ? `ok, ${many.result.value.length} values` : many.error,
      statuses257: tooMany.error ?? "ok",
    });
  },

  /** A sale transaction from `buyback`, not submitted: who has signed it, and does signing change the message. */
  async e7() {
    const w = await wallet();
    const card = ((state.packs.e3a as { cards?: string[] }).cards ?? [])[0];
    if (!card) throw new Error("e3 has no Card");
    const answer = await cc("buyback", { playerAddress: w.address, nftAddress: card });
    const transaction = (answer.body as Json | undefined)?.serializedTransaction as string | undefined;
    if (!transaction) return save("e7", { card, answer });
    const before = decode(transaction);
    const after = decode(await w.sign(transaction));
    save("e7", {
      card,
      answerKeys: Object.keys(answer.body as Json),
      transaction,
      before,
      afterSigners: after.signers,
      sameMessage: before.messageHash === after.messageHash,
    });
  },

  /** The Card-sending transactions, as the chain has them. */
  async e2(args) {
    const fromRuns = ["e3a", "e3b"].flatMap((k) => (state.packs[k] ? [state.packs[k] as Json] : []));
    const e3 = existsSync(join(DIR, "e3.json")) ? JSON.parse(readFileSync(join(DIR, "e3.json"), "utf8")) : undefined;
    const sends = new Set<string>(args);
    for (const r of [...(e3?.a.simultaneous ?? []), ...(e3?.a.retries ?? []), ...(e3?.b.afterAbort ?? [])]) {
      if (typeof r?.body?.transactionSignature === "string") sends.add(r.body.transactionSignature);
    }
    const out = [];
    for (const signature of sends) {
      const tx = await rpc<Json>("getTransaction", [
        signature,
        { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "finalized" },
      ]);
      out.push({ signature, tx: tx.result ?? tx.error });
    }
    const payments = [];
    for (const p of fromRuns) payments.push({ memo: p.memo, signature: p.signature, status: await status(String(p.signature)) });
    save("e2", { sends: out, payments });
  },
};

const genesis = await rpc<string>("getGenesisHash");
if (genesis.result !== DEVNET_GENESIS) {
  console.error("refusing: the RPC is not devnet");
  process.exit(2);
}
const [step, ...rest] = process.argv.slice(2);
const run = step ? steps[step] : undefined;
if (!run) {
  console.error(`usage: capture-pack-facts.ts ${Object.keys(steps).join("|")}`);
  process.exit(2);
}
await run(rest);
