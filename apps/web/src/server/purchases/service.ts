// How a paid pack is settled on the server (ticket 61): reserve, accept the signed payment, forward it, read the chain,
// open the pack and verify the delivery. Everything outside the process (Collector Crypt, the chain, the clock) comes in
// through `PurchaseDeps`, so the rules can be tested without either. The record and its invariants are in `store.ts`.
import { createHash } from "node:crypto";
import { isAddress } from "@solana/kit";
import type { Network } from "@/lib/config";
import { checkDelivery } from "./delivery";
import { findOrigin, type ProofRpc, proveExpiry } from "./expiryProof";
import {
  checkIssuedPack,
  checkPackMessage,
  messageHashOf,
  type PackTemplate,
  signaturesVerify,
} from "./packTx";
import type { CardInput, Purchase, PurchaseStore, Seen } from "./store";

export type CcAnswer = { status: number; body: unknown; retryAfterMs?: number };
export type ChainStatus = { status: "processed" | "confirmed" | "finalized"; err: boolean; slot: number };

export type PurchaseDeps = {
  store: PurchaseStore;
  template: PackTemplate;
  now: () => number;
  /** The pack's price in USDC base units, from the server's own pack list; undefined for a pack it does not sell. */
  priceOf: (packType: string) => Promise<number | undefined>;
  alert: (event: string, detail?: Record<string, unknown>) => void;
  /** Appends one line to the acceptance journal and returns once it is on disk. */
  journal: (line: string) => void;
  wait?: (ms: number) => Promise<void>;
  /** How long a Buyback Window is on this network: delivered Cards are listed that long, plus a day. */
  windowMs?: number;
  /** Purchases started in a day, unsigned Holds included, above which a person is told. Default 10,000. */
  reservationsADayAlert?: number;
  /** Switches for the live run; never set on mainnet. */
  forwardOff?: boolean;
  openerOff?: boolean;
  cc: {
    generatePack(player: string, packType: string): Promise<CcAnswer>;
    submit(signedTransaction: string): Promise<CcAnswer>;
    openPack(memo: string): Promise<CcAnswer>;
  };
  chain: {
    /** Undefined when the RPC did not answer. */
    blockhashValid(blockhash: string): Promise<{ valid: boolean; slot: number } | undefined>;
    /** At most 256 signatures, with history. Undefined when the RPC did not answer. */
    statuses(
      signatures: string[],
    ): Promise<{ contextSlot: number; values: (ChainStatus | null)[] } | undefined>;
    send(signedTransaction: string): Promise<void>;
    /** `getTransaction` with jsonParsed; null when not found. */
    transaction(signature: string, commitment: "confirmed" | "finalized"): Promise<unknown>;
    /** A finalized transaction's own bytes (base64), for adoption; null when the chain does not have it. */
    rawTransaction(
      signature: string,
    ): Promise<{ transaction: string; slot: number; blockTime: number; err: boolean } | null>;
    /** The providers a proof must complete on: all of them. */
    proofRpcs(): ProofRpc[];
  };
};

export type PurchaseView = {
  id: string;
  revision: number;
  network: Network;
  wallet: string;
  packType: string | null;
  createdAt: number;
  updatedAt: number;
  hold?: Purchase["hold"];
  payment: Purchase["payment"];
  acceptedAt?: number;
  signature?: string;
  chain: { seen: Seen; error: boolean };
  card?: {
    address: string;
    name: string;
    imageUrl: string | undefined;
    rarity: string | undefined;
    insuredValue: number | undefined;
    final: boolean;
    deliveredSlot?: number;
  };
  locksWallet: boolean;
  overdue: boolean;
  resolution?: string;
  resolutionSignature?: string;
};

export type Reply = { status: number; body: unknown };
export type PurchaseService = ReturnType<typeof createPurchaseService>;

/** When each forward attempt starts, after acceptance. */
const FORWARD_AT = [0, 2000, 5000, 10_000, 20_000, 40_000, 60_000];
const STATUS_PAGE = 256;
const RECENT_MS = 10 * 60_000;
const IDLE_DAYS_MS = 7 * 86_400_000;
const OLD_PAGE_EVERY_MS = 60_000;
const UNHEARD_WAIT_MS = 30_000;
const CANDIDATE_RECHECK_MS = 60_000;
const PROOF_RETRY_MS = 30_000;
const ORIGIN_RETRY_MS = 5000;
const FRESH_MS = 3 * 60_000;
const ROWS_A_DAY_ALERT = 10_000;
/** What `openPack` answers for a memo it does not have, which is also what it answers for a pack past its two hours. */
const NO_SUCH_PACK = /no spin transaction found/i;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);

/** How long until the next `openPack` for a Purchase whose opening started `age` ago. */
export function openDelay(age: number): number {
  if (age < FRESH_MS) return 1500;
  if (age < 10 * 60_000) return 5000;
  if (age < 135 * 60_000) return 30_000;
  if (age < 86_400_000) return 10 * 60_000;
  return 3_600_000;
}

type OpenAnswer = { kind: "waiting" } | { kind: "card"; card: CardInput } | { kind: "bad"; fields: string[] };

/** An `openPack` answer, read strictly: anything that is not a wait or a whole, consistent award is "bad". */
export function readOpenAnswer(status: number, body: unknown): OpenAnswer {
  const json = obj(body);
  const bad = (): OpenAnswer => ({ kind: "bad", fields: json ? Object.keys(json) : [] });
  if (!json) return bad();
  if (json.code === "WAITING_FOR_WEBHOOK") return { kind: "waiting" };
  if (status !== 200 || json.success !== true || json.code !== undefined || json.error !== undefined)
    return bad();
  const address = str(json.nft_address);
  const nft = obj(json.nftWon);
  const content = obj(nft?.content);
  const name = str(obj(content?.metadata)?.name);
  const openSignature = str(json.transactionSignature);
  if (!address || !isAddress(address) || nft?.id !== address || !name || !openSignature) return bad();
  const files = Array.isArray(content?.files) ? content.files : [];
  const front = obj(files[0]);
  return {
    kind: "card",
    card: {
      address,
      name,
      imageUrl: str(front?.cc_cdn) ?? str(obj(content?.links)?.image) ?? str(front?.uri),
      rarity: str(json.rarity),
      insuredValue: typeof json.insuredValue === "number" ? json.insuredValue : undefined,
      openSignature,
      awardJson: JSON.stringify({ ...json, nftWon: { id: address } }),
    },
  };
}

export function createPurchaseService(deps: PurchaseDeps) {
  const { store, cc, chain, now } = deps;
  const network = store.network;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const windowMs = (deps.windowMs ?? 30 * 86_400_000) + 86_400_000;
  const forwarding = new Set<string>();
  const opening = new Set<string>();
  const alerted = new Set<string>();
  const originTried = new Map<string, number>();
  let oldCursor = 0;
  let oldPageAt = 0;
  let proving = false;

  const alertOnce = (event: string, id: string, detail: Record<string, unknown> = {}) => {
    const key = `${event}:${id}`;
    if (alerted.has(key)) return;
    alerted.add(key);
    deps.alert(event, { purchase: id, ...detail });
  };

  function view(p: Purchase, byId = false): PurchaseView {
    const v: PurchaseView = {
      id: p.id,
      revision: p.version,
      network: p.network,
      wallet: p.wallet,
      packType: p.packType,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      payment: p.payment,
      chain: { seen: p.seen, error: p.seenErr },
      locksWallet: p.locksWallet,
      overdue: p.overdueAt !== null,
    };
    if (byId) v.hold = p.hold;
    if (p.acceptedAt !== null) v.acceptedAt = p.acceptedAt;
    if (p.payment !== "unsigned" && p.signature) v.signature = p.signature;
    if (p.card !== "none" && p.cardAddress && p.cardName && p.payment !== "failed") {
      v.card = {
        address: p.cardAddress,
        name: p.cardName,
        imageUrl: p.cardImage ?? undefined,
        rarity: p.cardRarity ?? undefined,
        insuredValue: p.cardInsured ?? undefined,
        final: p.card === "delivered",
      };
      if (p.deliveredSlot !== null) v.card.deliveredSlot = p.deliveredSlot;
    }
    if (p.resolution) v.resolution = p.resolution;
    if (p.resolutionSignature) v.resolutionSignature = p.resolutionSignature;
    return v;
  }

  const refuse = (
    status: number,
    code: string,
    error: string,
    extra: Record<string, unknown> = {},
  ): Reply => ({
    status,
    body: { error, code, ...extra },
  });

  async function reserve(input: {
    playerAddress: unknown;
    packType: unknown;
    price: unknown;
    network: unknown;
    attempt: unknown;
    holder: unknown;
  }): Promise<Reply> {
    const { playerAddress, packType, attempt, holder } = input;
    if (input.network !== network) return refuse(400, "WRONG_NETWORK", `This server is on ${network}.`);
    if (typeof playerAddress !== "string" || !isAddress(playerAddress)) {
      return refuse(400, "BAD_REQUEST", "playerAddress is not an address.");
    }
    if (
      typeof packType !== "string" ||
      typeof attempt !== "string" ||
      typeof holder !== "string" ||
      !attempt ||
      !holder
    ) {
      return refuse(400, "BAD_REQUEST", "packType, attempt and the holder key are required.");
    }
    const price = await deps.priceOf(packType);
    if (price === undefined) return refuse(400, "UNKNOWN_PACK", "This pack is not on sale.");
    if (Number(input.price) !== price)
      return refuse(409, "PRICE_CHANGED", "The pack's price has changed.", { price });

    const reserved = store.reserve({
      wallet: playerAddress,
      packType,
      price,
      attempt,
      holderHash: sha256(holder),
      now: now(),
    });
    if (reserved.kind === "refused") {
      return refuse(
        reserved.code === "BUSY" ? 503 : 409,
        reserved.code,
        "A purchase cannot be started right now.",
        {
          purchase:
            reserved.purchase && reserved.code === "PURCHASE_OPEN" ? view(reserved.purchase) : undefined,
        },
      );
    }
    if (reserved.kind === "same") {
      return {
        status: 200,
        body: { transaction: reserved.purchase.unsignedTx, purchase: view(reserved.purchase, true) },
      };
    }
    const { id } = reserved.purchase;
    const fail = (reply: Reply, reason: string): Reply => {
      store.voidHold(id, reason, now());
      return reply;
    };

    let answer: CcAnswer;
    try {
      answer = await cc.generatePack(playerAddress, packType);
    } catch (error) {
      return fail(
        refuse(502, "UPSTREAM", "Collector Crypt did not answer."),
        `generatePack threw: ${String(error)}`,
      );
    }
    const body = obj(answer.body);
    const memo = str(body?.memo);
    const transaction = str(body?.transaction);
    if (answer.status >= 400 || !memo || !transaction) {
      // their refusal ("Machine is empty") is passed on as it is, so the page's own wording for it still works
      const reply =
        answer.status >= 400
          ? { status: answer.status, body: answer.body }
          : refuse(502, "UPSTREAM", "Collector Crypt returned no pack.");
      return fail(reply, `generatePack answered ${answer.status}`);
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(Buffer.from(transaction, "base64"));
    } catch {
      return fail(
        refuse(502, "PACK_TEMPLATE", "Collector Crypt's pack could not be read."),
        "transaction is not base64",
      );
    }
    const checked = await checkIssuedPack(bytes, memo, deps.template, { player: playerAddress, price });
    if (!checked.ok) {
      deps.alert("pack-template", { purchase: id, packType, reason: checked.reason });
      return fail(
        refuse(502, "PACK_TEMPLATE", "Collector Crypt's pack is not what was asked for."),
        checked.reason,
      );
    }
    let hintSlot: number | undefined;
    for (let attemptNo = 0; attemptNo < 3 && hintSlot === undefined; attemptNo++) {
      if (attemptNo > 0) await wait(700);
      const valid = await chain.blockhashValid(checked.blockhash).catch(() => undefined);
      if (valid?.valid) hintSlot = valid.slot;
    }
    if (hintSlot === undefined) {
      return fail(
        refuse(503, "BLOCKHASH", "The Solana network did not confirm the pack. Try again."),
        "blockhash not seen valid",
      );
    }
    const issued = store.issue(
      id,
      {
        memo: checked.memo,
        signature: checked.signature,
        messageHash: checked.messageHash,
        blockhash: checked.blockhash,
        hintSlot,
        unsignedTx: transaction,
        amount: checked.amount,
        mint: checked.mint,
        destination: checked.destination,
      },
      now(),
    );
    if (!issued) return refuse(409, "HOLD_OVER", "This purchase was ended before it was ready.");
    return { status: 200, body: { transaction, purchase: view(issued, true) } };
  }

  async function submit(input: { signedTransaction: unknown; network: unknown }): Promise<Reply> {
    if (input.network !== network) return refuse(400, "WRONG_NETWORK", `This server is on ${network}.`);
    if (typeof input.signedTransaction !== "string")
      return refuse(400, "BAD_REQUEST", "signedTransaction is required.");
    const signed = input.signedTransaction;
    let bytes: Uint8Array;
    let hash: string;
    try {
      bytes = new Uint8Array(Buffer.from(signed, "base64"));
      hash = messageHashOf(bytes);
    } catch {
      return refuse(400, "UNKNOWN_TRANSACTION", "This is not a transaction this server issued.");
    }
    const known = store.byMessageHash(hash);
    if (!known) return refuse(400, "UNKNOWN_TRANSACTION", "This is not a transaction this server issued.");
    if (known.payment !== "unsigned") return { status: 200, body: { purchase: view(known, true) } };

    const notSent = (code: string, purchase: Purchase): Reply =>
      refuse(409, code, "Kasor did not send this payment.", { retry: false, purchase: view(purchase, true) });
    if (!signaturesVerify(bytes)) return notSent("BAD_SIGNATURE", known);
    // dead bytes must not end the wallet's other, still usable Holds; an RPC that does not answer refuses nothing
    const valid = known.blockhash
      ? await chain.blockhashValid(known.blockhash).catch(() => undefined)
      : undefined;
    if (valid && !valid.valid) return notSent("EXPIRED_BYTES", known);

    const accepted = store.accept(hash, signed, true, now());
    if (accepted.kind === "unknown")
      return refuse(400, "UNKNOWN_TRANSACTION", "This is not a transaction this server issued.");
    if (accepted.kind === "known") return { status: 200, body: { purchase: view(accepted.purchase, true) } };
    if (accepted.kind === "refused") return notSent(accepted.code, accepted.purchase);
    const p = accepted.purchase;
    deps.journal(
      JSON.stringify({
        at: now(),
        id: p.id,
        network,
        wallet: p.wallet,
        memo: p.memo,
        signature: p.signature,
        signedTx: signed,
      }),
    );
    return { status: 202, body: { purchase: view(p, true) } };
  }

  function cancel(input: { id: unknown; holder: unknown; network: unknown }): Reply {
    if (input.network !== network) return refuse(400, "WRONG_NETWORK", `This server is on ${network}.`);
    if (typeof input.id !== "string" || typeof input.holder !== "string")
      return refuse(400, "BAD_REQUEST", "id is required.");
    const p = store.get(input.id);
    if (!p) return refuse(404, "NOT_FOUND", "No such purchase.");
    if (!store.cancel(input.id, sha256(input.holder), now())) {
      const current = store.get(input.id) as Purchase;
      if (current.hold === "live")
        return refuse(403, "NOT_YOURS", "Only the browser that started this purchase can cancel it.");
      return { status: 200, body: { purchase: view(current, true) } };
    }
    return { status: 200, body: { purchase: view(store.get(input.id) as Purchase, true) } };
  }

  async function forwardOne(p: Purchase): Promise<void> {
    if (!p.signedTx || !p.signature || p.acceptedAt === null) return;
    const [answer] = await Promise.allSettled([cc.submit(p.signedTx), chain.send(p.signedTx)]);
    const at = now();
    const attempts = p.forwardAttempts + 1;
    const scheduled = p.acceptedAt + (FORWARD_AT[attempts] ?? 0);
    let nextAt = Math.max(at + 1000, scheduled);
    let done = attempts >= FORWARD_AT.length;
    let status: number | undefined;
    let code: string | undefined;
    let named: string | undefined;
    if (answer.status === "fulfilled") {
      const body = obj(answer.value.body);
      status = answer.value.status;
      code = str(body?.code);
      named = str(body?.signature);
      if (status === 429 && answer.value.retryAfterMs)
        nextAt = at + Math.min(answer.value.retryAfterMs, 60_000);
      if (status === 200 && body?.success === true) {
        if (named === p.signature) done = true;
        else deps.alert("forward-other-signature", { purchase: p.id, named });
      }
    }
    store.forwarded(p.id, { status, code, signature: named, nextAt: done ? null : nextAt, done }, at);
  }

  async function tickForward(): Promise<void> {
    if (deps.forwardOff) return;
    const due = store.dueForward(now()).filter((p) => !forwarding.has(p.id));
    await Promise.all(
      due.map(async (p) => {
        forwarding.add(p.id);
        try {
          await forwardOne(p);
        } finally {
          forwarding.delete(p.id);
        }
      }),
    );
  }

  async function readDelivery(id: string, signature: string, status: ChainStatus | null): Promise<void> {
    const p = store.get(id);
    if (p?.card !== "candidate" || p.openSignature !== signature) return;
    const at = now();
    if (status === null || status.err) {
      // the delivery left the chain (its fork lost) or failed: the Card is withdrawn and asked for again
      if (status?.err || at - (p.candidateAt ?? at) > CANDIDATE_RECHECK_MS) store.withdrawCandidate(id, at);
      return;
    }
    if (status.status !== "finalized" || p.payment !== "paid" || !p.memo || !p.cardAddress) return;
    const tx = await chain.transaction(signature, "finalized").catch(() => undefined);
    if (!tx) return;
    const checked = checkDelivery(tx, {
      memo: p.memo,
      card: p.cardAddress,
      wallet: p.wallet,
      feePayer: deps.template.feePayer,
    });
    if (checked.ok) store.deliver(id, checked.slot, at);
    else alertOnce("delivery-mismatch", id, { reason: checked.reason, signature });
  }

  async function readPage(
    entries: { id: string; signature: string; kind: "payment" | "delivery" }[],
  ): Promise<void> {
    if (entries.length === 0) return;
    const answer = await chain.statuses(entries.map((e) => e.signature)).catch(() => undefined);
    if (!answer) return;
    for (const [i, entry] of entries.entries()) {
      const status = answer.values[i] ?? null;
      if (entry.kind === "delivery") {
        await readDelivery(entry.id, entry.signature, status);
        continue;
      }
      store.observe(
        entry.id,
        {
          seen: status?.status ?? "none",
          err: status?.err ?? false,
          contextSlot: answer.contextSlot,
          slot: status?.slot,
        },
        now(),
      );
    }
  }

  /** One read of the chain: every payment in flight and every candidate's delivery, then issued payments nobody sent. */
  async function tickChain(): Promise<void> {
    const urgent = store.urgentSignatures();
    for (let i = 0; i < urgent.length; i += STATUS_PAGE) await readPage(urgent.slice(i, i + STATUS_PAGE));
    const at = now();
    const idle = store.idleSignatures(at - IDLE_DAYS_MS).map((e) => ({ ...e, kind: "payment" as const }));
    const recent = idle.filter((e) => e.endedAt >= at - RECENT_MS).slice(0, STATUS_PAGE);
    await readPage(recent);
    const old = idle.filter((e) => e.endedAt < at - RECENT_MS);
    if (old.length > 0 && at - oldPageAt >= OLD_PAGE_EVERY_MS) {
      oldPageAt = at;
      if (oldCursor >= old.length) oldCursor = 0;
      await readPage(old.slice(oldCursor, oldCursor + STATUS_PAGE));
      oldCursor += STATUS_PAGE;
    }
  }

  async function openOne(p: Purchase): Promise<void> {
    if (!p.memo || p.openFrom === null) return;
    const started = now();
    store.openStarted(p.id, started);
    let answer: CcAnswer;
    try {
      answer = await cc.openPack(p.memo);
    } catch (error) {
      // the call may have reached Collector Crypt and awarded: do not ask again at once
      store.opened(
        p.id,
        { nextAt: now() + UNHEARD_WAIT_MS, unheard: true, error: `openPack: ${String(error)}` },
        now(),
      );
      return;
    }
    const at = now();
    const cadence = at + openDelay(at - p.openFrom);
    if (answer.status === 429) {
      store.opened(p.id, { nextAt: at + Math.min(answer.retryAfterMs ?? 5000, 60_000) }, at);
      return;
    }
    const read = readOpenAnswer(answer.status, answer.body);
    if (read.kind === "waiting") {
      store.opened(p.id, { nextAt: cadence }, at);
      return;
    }
    if (
      read.kind === "bad" &&
      p.overdueAt !== null &&
      answer.status === 400 &&
      NO_SUCH_PACK.test(String(obj(answer.body)?.error))
    ) {
      // Seen on devnet 2 h 23 min after an unopened pack was paid (61/facts-e1-e7.md, E5b): Collector Crypt answers as it
      // does for a memo it never issued. Asking again cannot open it; a person follows up the refund.
      store.holdOpening(p.id, "pack-closed-upstream", at);
      deps.alert("pack-closed", { purchase: p.id, signature: p.signature });
      store.opened(p.id, { nextAt: cadence, error: "Collector Crypt no longer knows this pack" }, at);
      return;
    }
    if (read.kind === "bad") {
      alertOnce("open-answer", p.id, { status: answer.status, fields: read.fields });
      store.opened(
        p.id,
        { nextAt: cadence, error: `openPack answered ${answer.status} with ${read.fields.join(",")}` },
        at,
      );
      return;
    }
    const tx = await chain.transaction(read.card.openSignature, "confirmed").catch(() => undefined);
    if (!tx) {
      store.opened(p.id, { nextAt: at + 1500 }, at);
      return;
    }
    const checked = checkDelivery(tx, {
      memo: p.memo,
      card: read.card.address,
      wallet: p.wallet,
      feePayer: deps.template.feePayer,
    });
    if (!checked.ok) {
      if (checked.unknownShape) {
        store.holdOpening(p.id, "unknown-delivery-shape", at);
        deps.alert("delivery-unknown-shape", { purchase: p.id, signature: read.card.openSignature });
      } else {
        alertOnce("delivery-mismatch", p.id, { reason: checked.reason, signature: read.card.openSignature });
      }
      store.opened(p.id, { nextAt: cadence, error: checked.reason }, at);
      return;
    }
    const result = store.candidate(p.id, read.card, at);
    if (result === "conflict") deps.alert("different-card", { purchase: p.id, card: read.card.address });
    if (result === "resolved")
      deps.alert("open-after-resolution", { purchase: p.id, card: read.card.address });
    store.opened(p.id, { nextAt: at + CANDIDATE_RECHECK_MS }, at);
  }

  /** Asks Collector Crypt to open what is due: at most one call per Purchase, new rips and old ones in separate lanes. */
  async function tickOpen(): Promise<void> {
    if (deps.openerOff) return;
    const at = now();
    const ready = store.dueOpen(at).filter((p) => {
      if (opening.has(p.id) || p.openFrom === null) return false;
      const seenPaid = (p.seen === "confirmed" || p.seen === "finalized") && !p.seenErr;
      return seenPaid || at >= p.openFrom + 5000;
    });
    const fresh = ready.filter((p) => at - (p.openFrom ?? at) < FRESH_MS).slice(0, 4);
    const older = ready.filter((p) => at - (p.openFrom ?? at) >= FRESH_MS).slice(0, 2);
    await Promise.all(
      [...fresh, ...older].map(async (p) => {
        opening.add(p.id);
        try {
          await openOne(p);
        } finally {
          opening.delete(p.id);
        }
      }),
    );
  }

  /** Finds each accepted payment's origin block early, then proves the oldest overdue one expired, on every provider. */
  async function tickProof(): Promise<void> {
    if (proving) return;
    proving = true;
    try {
      const rpcs = chain.proofRpcs();
      const at = now();
      const [primary] = rpcs;
      if (primary) {
        for (const p of store.needingOrigin()) {
          if (!p.blockhash || p.hintSlot === null || at - (originTried.get(p.id) ?? 0) < ORIGIN_RETRY_MS)
            continue;
          originTried.set(p.id, at);
          const slot = await findOrigin(primary, p.blockhash, p.hintSlot);
          if (slot !== undefined) store.setOrigin(p.id, slot, now());
        }
      }
      const [due] = store.dueProof(now());
      if (!due?.signature || !due.blockhash) return;
      const payment = {
        signature: due.signature,
        blockhash: due.blockhash,
        originSlot: store.get(due.id)?.originSlot ?? null,
      };
      const results = rpcs.length > 0 ? await Promise.all(rpcs.map((rpc) => proveExpiry(rpc, payment))) : [];
      const landed = results.find((r) => r.verdict === "landed");
      if (landed?.verdict === "landed") {
        const tx = obj(await chain.transaction(due.signature, "finalized").catch(() => undefined));
        const meta = obj(tx?.meta);
        if (tx && meta) {
          store.observe(
            due.id,
            { seen: "finalized", err: meta.err !== null, contextSlot: landed.slot, slot: landed.slot },
            now(),
          );
          return;
        }
      }
      const [first] = results;
      if (first?.verdict === "expired" && results.every((r) => r.verdict === "expired")) {
        store.expire(
          due.id,
          { ...first.proof, rpc: results.map((r) => (r.verdict === "expired" ? r.proof.rpc : "")).join("+") },
          now(),
        );
        return;
      }
      const why =
        results.map((r) => (r.verdict === "unknown" ? r.why : r.verdict)).join("; ") || "no proof provider";
      store.proofTried(due.id, now() + PROOF_RETRY_MS, why, now());
    } finally {
      proving = false;
    }
  }

  /** Marks overdue Purchases and raises the alerts that mean a person should look. */
  async function tickHousekeeping(): Promise<void> {
    const at = now();
    store.markOverdue(at);
    // rows are never deleted, so a flood of unsigned reservations shows up here before it fills a disk
    const day = Math.floor(at / 86_400_000);
    if (store.startedSince(at - 86_400_000) > (deps.reservationsADayAlert ?? ROWS_A_DAY_ALERT))
      alertOnce("many-reservations", `day-${day}`);
    for (const p of store.unfinished()) {
      if (p.payment === "accepted" && p.acceptedAt !== null && at - p.acceptedAt > 15 * 60_000) {
        alertOnce("accepted-unknown", p.id, { signature: p.signature });
      }
      if (p.payment === "paid" && p.card === "none" && p.openFrom !== null && at - p.openFrom > 10 * 60_000) {
        alertOnce("paid-unopened", p.id, { signature: p.signature });
      }
      if (p.card === "candidate" && p.candidateAt !== null && at - p.candidateAt > 10 * 60_000) {
        alertOnce("candidate-undelivered", p.id, { signature: p.openSignature });
      }
    }
  }

  type CommandResult = { ok: boolean; message: string; replay?: boolean };

  /** Whether `tx` (jsonParsed) paid `amount` of `mint` into a token account owned by `wallet`. */
  function paidBack(tx: unknown, wallet: string, mint: string, amount: number): boolean {
    const meta = obj(obj(tx)?.meta);
    if (!meta || meta.err !== null) return false;
    const balances = (list: unknown) =>
      (Array.isArray(list) ? list : []).map(obj).filter((b) => b?.owner === wallet && b?.mint === mint);
    return balances(meta.postTokenBalances).some((post) => {
      const pre = balances(meta.preTokenBalances).find((b) => b?.accountIndex === post?.accountIndex);
      const before = BigInt(String(obj(pre?.uiTokenAmount)?.amount ?? "0"));
      const after = BigInt(String(obj(post?.uiTokenAmount)?.amount ?? "0"));
      return after - before === BigInt(amount);
    });
  }

  /**
   * One operator command, applied at most once (its id and result are written with the change). What it reads from the
   * chain is read first; the change itself is one transaction.
   */
  async function command(input: Record<string, unknown>): Promise<CommandResult> {
    const id = str(input.id);
    const action = str(input.action);
    if (!id || !action) return { ok: false, message: "a command needs an id and an action" };
    const before = store.commandResult(id);
    if (before !== undefined) return { ...(JSON.parse(before) as CommandResult), replay: true };
    const finish = (apply: () => CommandResult): CommandResult =>
      JSON.parse(store.command(id, now(), () => JSON.stringify(apply())).result) as CommandResult;
    const no = (message: string): CommandResult => ({ ok: false, message });

    if (action === "adopt") {
      const signature = str(input.signature);
      if (!signature) return no("adopt needs a signature");
      const raw = await chain.rawTransaction(signature).catch(() => null);
      if (!raw) return no("the chain has no finalized transaction with that signature");
      if (raw.err) return no("that transaction failed: nothing was paid");
      const bytes = new Uint8Array(Buffer.from(raw.transaction, "base64"));
      const checked = await checkPackMessage(bytes, deps.template);
      if (!checked.ok) return no(`not a pack payment: ${checked.reason}`);
      if (checked.signature !== signature || !signaturesVerify(bytes))
        return no("the transaction is not fully signed");
      return finish(() => {
        const known = store.bySignature(signature);
        if (known) {
          store.observe(
            known.id,
            { seen: "finalized", err: false, contextSlot: raw.slot, slot: raw.slot },
            now(),
          );
          return { ok: true, message: `purchase ${known.id} is ${store.get(known.id)?.payment}` };
        }
        const adopted = store.adopt(
          {
            wallet: checked.player,
            memo: checked.memo,
            signature,
            messageHash: checked.messageHash,
            blockhash: checked.blockhash,
            amount: checked.amount,
            mint: checked.mint,
            destination: checked.destination,
            slot: raw.slot,
            createdAt: raw.blockTime * 1000,
            signedTx: raw.transaction,
          },
          now(),
        );
        return { ok: true, message: `adopted as purchase ${adopted.id}` };
      });
    }

    const purchaseId = str(input.purchase);
    const p = purchaseId ? store.get(purchaseId) : undefined;
    const note = str(input.note) ?? "";
    if (action === "refund") {
      const signature = str(input.signature);
      if (!p || !signature) return no("refund needs a purchase and the refund's signature");
      if (p.payment !== "paid" || p.card === "delivered" || p.resolution)
        return no("only a paid, undelivered purchase can be refunded");
      const tx = await chain.transaction(signature, "finalized").catch(() => null);
      if (!tx || !p.mint || p.amount === null || !paidBack(tx, p.wallet, p.mint, p.amount)) {
        return no("that transaction is not a finalized payment of the pack's amount back to the Player");
      }
      return finish(() =>
        store.resolve(p.id, { kind: "refunded", signature, note }, now())
          ? { ok: true, message: `purchase ${p.id} is refunded` }
          : { ok: false, message: "the purchase changed meanwhile" },
      );
    }
    if (action === "write-off") {
      if (!p) return no("write-off needs a purchase");
      return finish(() =>
        store.resolve(p.id, { kind: "written-off", note }, now())
          ? { ok: true, message: `purchase ${p.id} is written off` }
          : {
              ok: false,
              message: "only an overdue, paid, undelivered purchase can be written off, with a note",
            },
      );
    }
    return no(`unknown action ${action}`);
  }

  return {
    network,
    command,
    reserve,
    submit,
    cancel,
    view,
    tickForward,
    tickChain,
    tickOpen,
    tickProof,
    tickHousekeeping,
    list(wallet: string, before: { deliveredAt: number; id: string } | undefined) {
      const listed = store.listForWallet(wallet, { now: now(), windowMs, limit: 50, before });
      return {
        network,
        wallet,
        seq: listed.seq,
        purchases: listed.purchases.map((p) => view(p)),
        next: listed.next,
      };
    },
    byId(id: string) {
      const p = store.get(id);
      return p ? { seq: store.seq(), purchase: view(p, true) } : undefined;
    },
  };
}
