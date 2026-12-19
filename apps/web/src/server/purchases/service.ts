import { createHash } from "node:crypto";
import { isAddress } from "@solana/kit";
import { type TableEntries, tablesFromLoaded, tablesNamedIn } from "@/lib/composedPayment";
import type { Network } from "@/lib/config";
import { OPEN_WINDOW_MS, type PackStuck, packStuck, REFUND_BY_MS } from "@/lib/packWait";
import { checkDelivery } from "./delivery";
import { findOrigin, type ProofRpc, proveExpiry, searchOrigin } from "./expiryProof";
import {
  checkComposedMessage,
  checkComposedPack,
  checkIssuedPack,
  checkPackMessage,
  messageHashOf,
  type PackTemplate,
  signaturesVerify,
} from "./packTx";
import { type RefundMode, refundNamed, refundProof } from "./refund";
import {
  type CardInput,
  type FundedBy,
  type Purchase,
  type PurchaseStore,
  REFUND_ASKED_FOR_MS,
  type Seen,
  UNHEARD_WAIT_MS,
} from "./store";

export type CcAnswer = { status: number; body: unknown; retryAfterMs?: number };
export type ChainStatus = { status: "processed" | "confirmed" | "finalized"; err: boolean; slot: number };

export type PurchaseDeps = {
  store: PurchaseStore;
  template: PackTemplate;
  now: () => number;
  priceOf: (packType: string) => Promise<number | undefined>;
  alert: (event: string, detail?: Record<string, unknown>) => void;
  journal: (line: string) => void;
  wait?: (ms: number) => Promise<void>;
  windowMs?: number;
  reservationsADayAlert?: number;
  genesisHash?: string;
  forwardOff?: boolean;
  openerOff?: boolean;
  proverOff?: boolean;
  /** What the refund lane may do; `report` when not given. The operator's command records a refund in every mode. */
  refunds?: RefundMode;
  cc: {
    generatePack(player: string, packType: string): Promise<CcAnswer>;
    submit(signedTransaction: string): Promise<CcAnswer>;
    openPack(memo: string): Promise<CcAnswer>;
    /** Collector Crypt's record of one Pack, by its memo: whether and how it was refunded. */
    packStatus(memo: string): Promise<CcAnswer>;
  };
  chain: {
    blockhashValid(blockhash: string): Promise<{ valid: boolean; slot: number } | undefined>;
    statuses(
      signatures: string[],
    ): Promise<{ contextSlot: number; values: (ChainStatus | null)[] } | undefined>;
    send(signedTransaction: string): Promise<void>;
    /** The entries of lookup tables, as the chain holds them at finalized; one that is not there is left out. */
    lookupTables(addresses: string[]): Promise<Record<string, string[]>>;
    transaction(signature: string, commitment: "confirmed" | "finalized"): Promise<unknown>;
    /** `loaded`: the addresses the chain loaded from the transaction's lookup tables, in its order. */
    rawTransaction(signature: string): Promise<{
      transaction: string;
      slot: number;
      blockTime: number;
      err: boolean;
      loaded?: { writable: string[]; readonly: string[] };
    } | null>;
    proofRpcs(): ProofRpc[];
    proofRpcFor(url: string): ProofRpc;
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
  /** The Loan whose borrowed money paid for this pack, when the Player ripped again with a Card. */
  fundedBy?: FundedBy;
  /** Paid and not opened for a reason the buyer is told, with when the refund is expected. */
  stuck?: PackStuck;
};

/** `replayed` marks the answer to an attempt reserved before: the purchase is an earlier request's, never sent to the browser. */
export type Reply = { status: number; body: unknown; replayed?: true };
export type PurchaseService = ReturnType<typeof createPurchaseService>;

const FORWARD_AT = [0, 2000, 5000, 10_000, 20_000, 40_000, 60_000];
const STATUS_PAGE = 256;
const RECENT_MS = 10 * 60_000;
const IDLE_DAYS_MS = 7 * 86_400_000;
const OLD_PAGE_EVERY_MS = 60_000;
const IDLE_EVERY_MS = 5000;
const CANDIDATE_RECHECK_MS = 60_000;
const PROOF_RETRY_MS = 30_000;
const PROOF_RETRY_MAX_MS = 10 * 60_000;
const ORIGIN_RETRY_MS = 5000;
const ORIGIN_TURN_MS = 5000;
const FRESH_MS = 3 * 60_000;
const ROWS_A_DAY_ALERT = 10_000;
const URGENT_AFTER_MS = OPEN_WINDOW_MS - 30 * 60_000;
/** A stuck Pack is asked about at most this often, and at most this many in one turn. */
const REFUND_ASK_EVERY_MS = 10 * 60_000;
const REFUNDS_A_TURN = 3;
/** What `openPack` answers for a memo it does not have, which is also what it answers for a pack past its two hours. */
const NO_SUCH_PACK = /no spin transaction found/i;
/** `openPack`'s 409 when the machine has no Card to cover the Pack: nothing was drawn and the Pack stays unopened. */
export const NOT_COVERED = "PACK_NOT_COVERED";
/** How often a Pack the machine could not cover is asked for again: cards come back when other Packs are refunded. */
const NOT_COVERED_EVERY_MS = 30_000;

/** What the buyer of a Purchase is told while its Pack is paid and not opened (`packStuck`). */
export function stuckOf(p: Purchase, now: number): PackStuck | undefined {
  return packStuck({
    createdAt: p.createdAt,
    paid: p.payment === "paid",
    opened: p.card !== "none",
    resolution: p.resolution,
    refund: p.resolutionSignature,
    overdue: p.overdueAt !== null,
    notCovered: p.openRefusal === NOT_COVERED,
    now,
  });
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "unknown";
  }
};
const sameHostName = (a: string, b: string) => {
  try {
    const name = (url: string) => new URL(url).hostname.replace(/\.$/, "").toLowerCase();
    return name(a) === name(b);
  } catch {
    return true;
  }
};
const sameSettlement = (now: Purchase | undefined, then: Purchase) =>
  now !== undefined &&
  now.hold === then.hold &&
  now.payment === then.payment &&
  now.card === then.card &&
  now.openSignature === then.openSignature &&
  now.resolution === then.resolution &&
  now.openHold === then.openHold &&
  now.overdueAt === then.overdueAt;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);

export function openDelay(age: number): number {
  if (age < FRESH_MS) return 1500;
  if (age < 10 * 60_000) return 5000;
  if (age < 135 * 60_000) return 30_000;
  if (age < 86_400_000) return 10 * 60_000;
  return 3_600_000;
}

type OpenAnswer = { kind: "waiting" } | { kind: "card"; card: CardInput } | { kind: "bad"; fields: string[] };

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

/** A Loan named by the Player's browser: a Card's address and a Loan number; null when it is neither. */
function readFundedBy(value: unknown): FundedBy | null {
  const v = obj(value);
  const card = str(v?.card);
  const loanNumber = str(v?.loanNumber);
  if (!card || !isAddress(card) || !loanNumber || !/^\d{1,20}$/.test(loanNumber)) return null;
  return { card, loanNumber };
}

export function createPurchaseService(deps: PurchaseDeps) {
  const { store, cc, chain, now } = deps;
  const network = store.network;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const windowMs = (deps.windowMs ?? 30 * 86_400_000) + 86_400_000;
  const forwarding = new Set<string>();
  const opening = { ids: new Set<string>(), fresh: 0, older: 0 };
  const alerted = new Set<string>();
  const originTried = new Map<string, number>();
  /** Where each unfinished origin search resumes. Kept in memory, so a restart searches from the top. */
  const originResume = new Map<string, { slot: number; failed: boolean }>();
  /** How long each incomplete proof last waited. Kept in memory, so a restart starts every purchase again at `PROOF_RETRY_MS`. */
  const proofWait = new Map<string, number>();
  let oldCursor = 0;
  let recentCursor = 0;
  let idleReadAt = Number.NEGATIVE_INFINITY;
  let oldPageAt = 0;
  let proving = false;
  let searching = false;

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
    if (p.card !== "none" && p.cardAddress && p.cardName && p.payment !== "failed" && !p.resolution) {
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
    const fundedBy = store.fundedBy(p.id);
    if (fundedBy) v.fundedBy = fundedBy;
    const stuck = stuckOf(p, now());
    if (stuck) v.stuck = stuck;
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
    fundedBy?: unknown;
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
    const fundedBy = input.fundedBy === undefined ? undefined : readFundedBy(input.fundedBy);
    if (fundedBy === null) {
      return refuse(400, "BAD_REQUEST", "fundedBy must name a Card and a Loan number.");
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
      if (
        reserved.code === "ATTEMPT_OVER" &&
        reserved.purchase?.hold === "lapsed" &&
        reserved.purchase.payment === "unsigned"
      )
        return refuse(409, "RESERVATION_EXPIRED", "Reserve again before signing.");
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
    if (fundedBy) store.fund(reserved.purchase.id, fundedBy, now());
    if (reserved.kind === "same") {
      const { blockhash, id } = reserved.purchase;
      const validity = blockhash && (await chain.blockhashValid(blockhash).catch(() => undefined));
      const current = store.get(id);
      if (current?.payment !== "unsigned" || current.hold !== "live")
        return refuse(409, "ATTEMPT_OVER", "This attempt has ended.");
      // An RPC outage says nothing about expiry. Submit checks the blockhash again.
      if (validity && !validity.valid) {
        if (!store.cancel(id, sha256(holder), now()))
          return refuse(409, "ATTEMPT_OVER", "This attempt has ended.");
        return refuse(409, "RESERVATION_EXPIRED", "Reserve again before signing.");
      }
      return {
        replayed: true,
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
        refuse(502, "UPSTREAM", "The vault did not answer."),
        `generatePack threw: ${String(error)}`,
      );
    }
    const body = obj(answer.body);
    const memo = str(body?.memo);
    const transaction = str(body?.transaction);
    if (answer.status >= 400 || !memo || !transaction) {
      const reply =
        answer.status >= 400
          ? { status: answer.status, body: answer.body }
          : refuse(502, "UPSTREAM", "The vault returned no pack.");
      return fail(reply, `generatePack answered ${answer.status}`);
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(Buffer.from(transaction, "base64"));
    } catch {
      return fail(
        refuse(502, "PACK_TEMPLATE", "The vault's pack could not be read."),
        "transaction is not base64",
      );
    }
    const checked = await checkIssuedPack(bytes, memo, deps.template, { player: playerAddress, price });
    if (!checked.ok) {
      deps.alert("pack-template", { purchase: id, packType, reason: checked.reason });
      return fail(
        refuse(502, "PACK_TEMPLATE", "The vault's pack is not what was asked for."),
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
    let issued: Purchase | undefined;
    try {
      issued = store.issue(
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
    } catch (error) {
      deps.alert("pack-repeated", { purchase: id, error: String(error) });
      return fail(refuse(502, "PACK_TEMPLATE", "The vault's pack is not what was asked for."), String(error));
    }
    if (!issued) return refuse(409, "HOLD_OVER", "This purchase was ended before it was ready.");
    return { status: 200, body: { transaction, purchase: view(issued, true) } };
  }

  /** A Purchase paid by a transaction Kasor composed: its record holds the vault's issued payment under another hash. */
  const isComposed = (p: Purchase) => {
    if (!p.unsignedTx || !p.messageHash) return false;
    return messageHashOf(new Uint8Array(Buffer.from(p.unsignedTx, "base64"))) !== p.messageHash;
  };

  /** The lookup tables a transaction names, read from the chain; undefined when the chain did not answer. */
  async function tablesOf(bytes: Uint8Array): Promise<TableEntries | undefined> {
    const names = tablesNamedIn(bytes);
    return names.length ? chain.lookupTables(names).catch(() => undefined) : {};
  }

  /**
   * `purchase` names the reservation a composed payment pays for: a transaction of the Player's own, with a swap in front
   * of the Pack's payment, whose bytes the server did not issue and so cannot find by their hash.
   */
  async function submit(input: {
    signedTransaction: unknown;
    network: unknown;
    purchase?: unknown;
  }): Promise<Reply> {
    if (input.network !== network) return refuse(400, "WRONG_NETWORK", `This server is on ${network}.`);
    if (typeof input.signedTransaction !== "string")
      return refuse(400, "BAD_REQUEST", "signedTransaction is required.");
    const signed = input.signedTransaction;
    const unknown = refuse(400, "UNKNOWN_TRANSACTION", "This is not a transaction this server issued.");
    // `check` names what a composed payment failed: a wallet that rewrites the transaction is told apart by it.
    const notSent = (code: string, purchase: Purchase, failed?: { check: string; reason: string }): Reply => {
      console.warn(
        JSON.stringify({ level: "warn", msg: "payment-not-sent", purchase: purchase.id, code, ...failed }),
      );
      return refuse(409, code, "Kasor did not send this payment.", {
        retry: false,
        purchase: view(purchase, true),
        ...failed,
      });
    };
    let bytes: Uint8Array;
    let hash: string;
    try {
      bytes = new Uint8Array(Buffer.from(signed, "base64"));
      hash = messageHashOf(bytes);
    } catch {
      return unknown;
    }
    let known = store.byMessageHash(hash);
    let composed: { signature: string; messageHash: string; blockhash: string } | undefined;
    if (!known) {
      const named = typeof input.purchase === "string" ? store.get(input.purchase) : undefined;
      if (!named?.unsignedTx) return unknown;
      if (named.payment !== "unsigned") return notSent("ALREADY_SIGNED", named);
      // A wallet may load the payment's accounts from the transaction's lookup tables: read as the chain will read them.
      const tables = await tablesOf(bytes);
      if (!tables)
        return refuse(503, "TABLES", "The Solana network did not answer. The payment was not sent.", {
          retry: true,
        });
      const checked = checkComposedPack(
        bytes,
        new Uint8Array(Buffer.from(named.unsignedTx, "base64")),
        tables,
      );
      if (!checked.ok)
        return notSent("NOT_THIS_PAYMENT", named, { check: checked.check, reason: checked.reason });
      known = named;
      composed = checked;
    }
    if (known.payment !== "unsigned") return { status: 200, body: { purchase: view(known, true) } };

    if (!signaturesVerify(bytes)) return notSent("BAD_SIGNATURE", known);
    const blockhash = composed?.blockhash ?? known.blockhash;
    const valid = blockhash ? await chain.blockhashValid(blockhash).catch(() => undefined) : undefined;
    const current = store.get(known.id) ?? known;
    if (current.payment !== "unsigned") return { status: 200, body: { purchase: view(current, true) } };
    if (valid && !valid.valid) return notSent("EXPIRED_BYTES", current);
    // An expiry proof starts from the slot the blockhash was seen valid at, so a composed payment waits for that reading.
    if (composed && !valid)
      return refuse(503, "BLOCKHASH", "The Solana network did not answer. The payment was not sent.", {
        retry: true,
      });

    const at = now();
    const refusal = composed ? store.composedRefusal(current.id, at) : store.acceptRefusal(hash, at);
    if (refusal) return notSent(refusal, current);
    try {
      deps.journal(
        JSON.stringify({
          at: now(),
          id: current.id,
          network,
          wallet: current.wallet,
          memo: current.memo,
          signature: composed?.signature ?? current.signature,
          signedTx: signed,
        }),
      );
    } catch (error) {
      deps.alert("journal-failed", { purchase: current.id, error: String(error) });
      return refuse(503, "STORE_BUSY", "The payment could not be recorded. It was not sent.", {
        retry: true,
      });
    }
    const accepted =
      composed && valid
        ? store.acceptComposed(current.id, signed, { ...composed, hintSlot: valid.slot }, at)
        : store.accept(hash, signed, true, at);
    if (accepted.kind === "unknown") return unknown;
    if (accepted.kind === "known") return { status: 200, body: { purchase: view(accepted.purchase, true) } };
    if (accepted.kind === "refused") return notSent(accepted.code, accepted.purchase);
    return { status: 202, body: { purchase: view(accepted.purchase, true) } };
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
    // The vault's submit endpoint takes only the payment it issued: a composed one reaches the chain through ours alone.
    const [, answer] = await Promise.allSettled([
      chain.send(p.signedTx),
      ...(isComposed(p) ? [] : [cc.submit(p.signedTx)]),
    ]);
    const at = now();
    const attempts = p.forwardAttempts + 1;
    const scheduled = p.acceptedAt + (FORWARD_AT[attempts] ?? 0);
    let nextAt = Math.max(at + 1000, scheduled);
    let done = attempts >= FORWARD_AT.length;
    let status: number | undefined;
    let code: string | undefined;
    let named: string | undefined;
    if (answer?.status === "fulfilled") {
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
    if (checked.ok) store.deliver(id, checked.slot, at, signature);
    else alertOnce("delivery-mismatch", id, { reason: checked.reason, signature });
  }

  async function readPage(
    entries: { id: string; signature: string; kind: "payment" | "delivery" }[],
  ): Promise<void> {
    if (entries.length === 0) return;
    const answer = await chain.statuses(entries.map((e) => e.signature)).catch(() => undefined);
    if (!answer) return;
    const deliveries: Promise<void>[] = [];
    for (const [i, entry] of entries.entries()) {
      const status = answer.values[i] ?? null;
      if (entry.kind === "delivery") {
        deliveries.push(readDelivery(entry.id, entry.signature, status));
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
    if (deliveries.length > 0) await Promise.all(deliveries);
  }

  async function tickChain(): Promise<void> {
    const urgent = store.urgentSignatures();
    for (let i = 0; i < urgent.length; i += STATUS_PAGE) await readPage(urgent.slice(i, i + STATUS_PAGE));
    const at = now();
    if (at - idleReadAt < IDLE_EVERY_MS) return;
    idleReadAt = at;
    const idle = store.idleSignatures(at - IDLE_DAYS_MS).map((e) => ({ ...e, kind: "payment" as const }));
    const recent = idle.filter((e) => e.endedAt >= at - RECENT_MS);
    if (recentCursor >= recent.length) recentCursor = 0;
    await readPage(recent.slice(recentCursor, recentCursor + STATUS_PAGE));
    recentCursor += STATUS_PAGE;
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
    if (answer.status >= 500) {
      store.opened(
        p.id,
        { nextAt: Math.max(cadence, at + 10_000), error: `openPack answered ${answer.status}` },
        at,
      );
      return;
    }
    if (answer.status === 409 && obj(answer.body)?.code === NOT_COVERED) {
      store.opened(
        p.id,
        {
          nextAt: Math.max(cadence, at + NOT_COVERED_EVERY_MS),
          error: "the machine is out of cards",
          refusal: NOT_COVERED,
        },
        at,
      );
      store.queueAlertOnce(p.id, "pack-not-covered", { packType: p.packType, signature: p.signature }, at);
      return;
    }
    const read = readOpenAnswer(answer.status, answer.body);
    if (read.kind === "waiting") {
      store.opened(p.id, { nextAt: cadence, refusal: null }, at);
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
      store.opened(p.id, { nextAt: cadence, error: "The vault no longer knows this pack" }, at);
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
      store.opened(p.id, { nextAt: at + 1500, refusal: null }, at);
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
      store.opened(p.id, { nextAt: cadence, error: checked.reason, refusal: null }, at);
      return;
    }
    const result = store.candidate(p.id, read.card, at);
    if (result === "conflict") deps.alert("different-card", { purchase: p.id, card: read.card.address });
    if (result === "resolved")
      deps.alert("open-after-resolution", { purchase: p.id, card: read.card.address });
    store.opened(p.id, { nextAt: at + CANDIDATE_RECHECK_MS, refusal: null }, at);
  }

  async function tickOpen(): Promise<void> {
    if (deps.openerOff) return;
    const at = now();
    const ready = store.dueOpen(at).filter((p) => {
      if (opening.ids.has(p.id) || p.openFrom === null) return false;
      const seenPaid = (p.seen === "confirmed" || p.seen === "finalized") && !p.seenErr;
      return seenPaid || at >= p.openFrom + 5000;
    });
    const isFresh = (p: Purchase) => at - (p.openFrom ?? at) < FRESH_MS;
    const free = { fresh: 4 - opening.fresh, older: 2 - opening.older };
    const chosen = [
      ...ready.filter(isFresh).slice(0, Math.max(0, free.fresh)),
      ...ready.filter((p) => !isFresh(p)).slice(0, Math.max(0, free.older)),
    ];
    await Promise.all(
      chosen.map(async (p) => {
        const lane = isFresh(p) ? "fresh" : "older";
        opening.ids.add(p.id);
        opening[lane]++;
        try {
          await openOne(p);
        } finally {
          opening.ids.delete(p.id);
          opening[lane]--;
        }
      }),
    );
  }

  async function landedOutcome(signature: string, rpcs: ProofRpc[]): Promise<{ err: boolean } | undefined> {
    const meta = obj(obj(await chain.transaction(signature, "finalized").catch(() => undefined))?.meta);
    // only an answer that states the outcome: a meta without `err` says nothing either way
    if (meta && "err" in meta) return { err: meta.err !== null };
    for (const rpc of rpcs) {
      const outcome = await rpc.transactionOutcome?.(signature).catch(() => undefined);
      if (outcome) return outcome;
    }
    return undefined;
  }

  const sameProof = (
    a: Awaited<ReturnType<typeof proveExpiry>>,
    b: Awaited<ReturnType<typeof proveExpiry>>,
  ) =>
    a.verdict === "expired" &&
    b.verdict === "expired" &&
    a.proof.kind === b.proof.kind &&
    a.proof.originSlot === b.proof.originSlot &&
    a.proof.lastSlot === b.proof.lastSlot &&
    a.proof.lastHash === b.proof.lastHash;

  async function sameCluster(rpcs: ProofRpc[]): Promise<boolean> {
    try {
      const hashes = await Promise.all(rpcs.map((rpc) => rpc.genesisHash?.()));
      return (
        hashes.every((h) => h === hashes[0]) &&
        (deps.genesisHash === undefined || hashes[0] === deps.genesisHash)
      );
    } catch {
      return false;
    }
  }

  /**
   * Looks for the origin block of one accepted payment whose origin is not recorded yet, in its own lane so a slow
   * search never holds up a due proof. A turn ends after `ORIGIN_TURN_MS` or at a failed read, and the next resumes
   * where it stopped: at once after the deadline, `ORIGIN_RETRY_MS` later after a failure. The purchase that has waited
   * longest since its last turn, or since it was accepted, goes next.
   */
  async function tickOrigin(): Promise<void> {
    if (searching || deps.proverOff) return;
    searching = true;
    try {
      const [primary] = chain.proofRpcs();
      const needing = store.needingOrigin();
      const ids = new Set(needing.map((p) => p.id));
      for (const map of [originTried, originResume])
        for (const id of map.keys()) if (!ids.has(id)) map.delete(id);
      if (!primary) return;
      const at = now();
      const waitedSince = (p: Purchase) => originTried.get(p.id) ?? p.acceptedAt ?? 0;
      const [p] = needing
        .filter(
          (p) =>
            p.blockhash &&
            p.hintSlot !== null &&
            (originResume.get(p.id)?.failed === false ||
              at - (originTried.get(p.id) ?? 0) >= ORIGIN_RETRY_MS),
        )
        .sort((a, b) => waitedSince(a) - waitedSince(b));
      if (!p?.blockhash || p.hintSlot === null) return;
      const result = await searchOrigin(primary, p.blockhash, p.hintSlot, {
        resumeAt: originResume.get(p.id)?.slot,
        stop: () => now() - at >= ORIGIN_TURN_MS,
      });
      originTried.set(p.id, now());
      if ("resumeAt" in result) originResume.set(p.id, { slot: result.resumeAt, failed: result.failed });
      else originResume.delete(p.id);
      if ("found" in result) store.setOrigin(p.id, result.found, now());
    } finally {
      searching = false;
    }
  }

  async function tickProof(): Promise<void> {
    if (proving || deps.proverOff) return;
    proving = true;
    try {
      const rpcs = chain.proofRpcs();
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
        const outcome = await landedOutcome(due.signature, rpcs);
        if (outcome) {
          store.observe(
            due.id,
            { seen: "finalized", err: outcome.err, contextSlot: landed.slot, slot: landed.slot },
            now(),
          );
          return;
        }
      }
      const [first] = results;
      if (
        first?.verdict === "expired" &&
        results.every((r) => sameProof(r, first)) &&
        (await sameCluster(rpcs))
      ) {
        store.expire(
          due.id,
          { ...first.proof, rpc: results.map((r) => (r.verdict === "expired" ? r.proof.rpc : "")).join("+") },
          now(),
        );
        return;
      }
      const why =
        results.map((r) => (r.verdict === "unknown" ? r.why : r.verdict)).join("; ") || "no proof provider";
      for (const id of proofWait.keys()) if (store.get(id)?.payment !== "accepted") proofWait.delete(id);
      const waited = proofWait.get(due.id);
      const wait = waited === undefined ? PROOF_RETRY_MS : Math.min(waited * 2, PROOF_RETRY_MAX_MS);
      proofWait.set(due.id, wait);
      store.proofTried(due.id, now() + wait, why, now());
    } finally {
      proving = false;
    }
  }

  const refundAsked = new Map<string, number>();
  let refunding = false;

  /**
   * Asks Collector Crypt whether a Pack that never opened was refunded, and records a refund it names only once the chain
   * shows the buyer was paid back from Collector Crypt's own account. Anything less records nothing: the operator is told
   * once, and the refund command stays.
   */
  async function tickRefunds(): Promise<void> {
    if (refunding || deps.refunds === "off") return;
    refunding = true;
    try {
      const at = now();
      const candidates = store.refundCandidates(at);
      const ids = new Set(candidates.map((p) => p.id));
      for (const id of refundAsked.keys()) if (!ids.has(id)) refundAsked.delete(id);
      const due = candidates
        .filter((p) => at - (refundAsked.get(p.id) ?? 0) >= REFUND_ASK_EVERY_MS)
        .sort((a, b) => (refundAsked.get(a.id) ?? 0) - (refundAsked.get(b.id) ?? 0))
        .slice(0, REFUNDS_A_TURN);
      for (const p of due) {
        refundAsked.set(p.id, at);
        await checkRefund(p);
      }
    } finally {
      refunding = false;
    }
  }

  async function checkRefund(p: Purchase): Promise<void> {
    if (!p.memo || !p.signature || !p.mint || p.amount === null || p.paidSlot === null) return;
    const answer = await deps.cc.packStatus(p.memo).catch(() => undefined);
    if (answer?.status !== 200) return;
    const paid = {
      wallet: p.wallet,
      mint: p.mint,
      amount: p.amount,
      paidSlot: p.paidSlot,
      signature: p.signature,
    };
    const refund = refundNamed(answer.body, paid);
    if (!refund) return;
    const tx = await chain.transaction(refund, "finalized").catch(() => undefined);
    // not finalized yet, or the node did not answer: ask again later
    if (!tx) return;
    const unproven = (why: string) =>
      store.queueAlertOnce(p.id, "refund-unproven", { signature: p.signature, refund, why }, now());
    const proof = refundProof(tx, paid, [
      ...deps.template.treasuries,
      ...(p.destination ? [p.destination] : []),
    ]);
    if (!proof.ok) return void unproven(proof.why);
    if ((deps.refunds ?? "report") === "report")
      return void store.queueAlertOnce(p.id, "refund-found", { signature: p.signature, refund }, now());
    let recorded: ReturnType<typeof store.refundedByVault>;
    try {
      recorded = store.refundedByVault(p.id, refund, now());
    } catch (error) {
      // the purchase file refused the write: say so now, from memory, as the stored alert may fail the same way
      deps.alert("refund-unproven", {
        purchase: p.id,
        signature: p.signature,
        refund,
        why: `the refund could not be written: ${String(error)}`,
      });
      return;
    }
    if (recorded === "taken") unproven("that transaction is already recorded for another purchase");
  }

  async function tickHousekeeping(): Promise<void> {
    const at = now();
    store.markOverdue(at);
    const day = Math.floor(at / 86_400_000);
    if (store.startedSince(at - 86_400_000) > (deps.reservationsADayAlert ?? ROWS_A_DAY_ALERT))
      alertOnce("many-reservations", `day-${day}`);
    const queueOnce = (event: string, id: string, detail: Record<string, unknown>) =>
      store.queueAlertOnce(id, event, detail, at);
    for (const p of store.unfinished()) {
      if (p.payment === "accepted" && p.acceptedAt !== null && at - p.acceptedAt > 15 * 60_000) {
        queueOnce("accepted-unknown", p.id, { signature: p.signature });
      }
      if (
        p.payment === "paid" &&
        p.card === "none" &&
        p.overdueAt === null &&
        p.openFrom !== null &&
        at - p.openFrom > 10 * 60_000
      ) {
        queueOnce("paid-unopened", p.id, { signature: p.signature });
      }
      // Collector Crypt closes an unopened pack two hours after it was built (E5b): 30 minutes before that, say so again
      if (
        p.payment === "paid" &&
        p.card === "none" &&
        p.overdueAt === null &&
        at - p.createdAt > URGENT_AFTER_MS
      ) {
        queueOnce("paid-unopened-urgent", p.id, { signature: p.signature, minutesLeft: 30 });
      }
      if (
        p.payment === "paid" &&
        p.card === "none" &&
        at - p.createdAt > REFUND_BY_MS + REFUND_ASKED_FOR_MS &&
        // the operator already heard about this Pack's refund: one refund alert for each Pack
        !store.alerted(p.id, ["refund-found", "refund-unproven"])
      ) {
        queueOnce("refund-missing", p.id, { signature: p.signature });
      }
      if (p.card === "candidate" && p.candidateAt !== null && at - p.candidateAt > 10 * 60_000) {
        queueOnce("candidate-undelivered", p.id, { signature: p.openSignature });
      }
    }
    for (const pending of store.pendingAlerts()) {
      try {
        deps.alert(pending.event, pending.detail);
        store.alertSent(pending.id, now());
      } catch {
        break;
      }
    }
  }

  type CommandResult = { ok: boolean; message: string; replay?: boolean };

  function paidBack(tx: unknown, wallet: string, mint: string, amount: number): boolean {
    const meta = obj(obj(tx)?.meta);
    if (!meta || meta.err !== null) return false;
    if (!Array.isArray(meta.preTokenBalances) || !Array.isArray(meta.postTokenBalances)) return false;
    const held = (list: unknown) =>
      (Array.isArray(list) ? list : [])
        .map(obj)
        .filter((b) => b?.owner === wallet && b?.mint === mint)
        .reduce((sum, b) => sum + BigInt(String(obj(b?.uiTokenAmount)?.amount ?? "0")), 0n);
    return held(meta.postTokenBalances) - held(meta.preTokenBalances) === BigInt(amount);
  }

  async function command(input: Record<string, unknown>): Promise<CommandResult> {
    const id = str(input.id);
    const action = str(input.action);
    if (!id || !action) return { ok: false, message: "a command needs an id and an action" };
    const before = store.commandResult(id);
    if (before !== undefined) return { ...(JSON.parse(before) as CommandResult), replay: true };
    const finish = (apply: () => CommandResult, seen?: Purchase): CommandResult =>
      JSON.parse(
        store.command(id, now(), () =>
          JSON.stringify(
            seen && !sameSettlement(store.get(seen.id), seen)
              ? {
                  ok: false,
                  message: "the purchase changed while the command was being checked; run it again",
                }
              : apply(),
          ),
        ).result,
      ) as CommandResult;
    const finishFor = (seen: Purchase, apply: () => CommandResult) => finish(apply, seen);
    const no = (message: string): CommandResult => ({ ok: false, message });

    if (action === "adopt") {
      const signature = str(input.signature);
      if (!signature) return no("adopt needs a signature");
      const raw = await chain.rawTransaction(signature).catch(() => null);
      if (!raw) return no("the chain has no finalized transaction with that signature");
      if (raw.err) return no("that transaction failed: nothing was paid");
      const bytes = new Uint8Array(Buffer.from(raw.transaction, "base64"));
      const issuedShape = await checkPackMessage(bytes, deps.template);
      // A landed payment is read by what the chain loaded for it: its tables may have been closed since.
      const tables = issuedShape.ok
        ? {}
        : raw.loaded
          ? tablesFromLoaded(bytes, raw.loaded)
          : await tablesOf(bytes);
      if (!tables) return no("the chain did not answer for the tables the transaction loads from: try again");
      // A payment Kasor composed is the Player's own transaction, not the vault's: it is read by its own rule.
      const checked = issuedShape.ok ? issuedShape : await checkComposedMessage(bytes, deps.template, tables);
      if (!checked.ok) {
        const vaults = issuedShape.ok ? "" : `${issuedShape.reason}; nor a composed one: `;
        return no(`not a pack payment: ${vaults}${checked.reason}`);
      }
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
        const reserved = store.byMemo(checked.memo);
        // A composed payment is held to the one issued for its reservation, as on submit: its own memo and transfer
        // only say the vault's shape, not the Pack's price.
        if (
          reserved &&
          !issuedShape.ok &&
          !(
            reserved.unsignedTx &&
            checkComposedPack(bytes, new Uint8Array(Buffer.from(reserved.unsignedTx, "base64")), tables).ok
          )
        )
          return no(`not the payment issued for purchase ${reserved.id}`);
        if (reserved) {
          const landed = { seen: "finalized" as const, err: false, contextSlot: raw.slot, slot: raw.slot };
          const taken =
            reserved.wallet === checked.player &&
            store.acceptLanded(
              reserved.id,
              raw.transaction,
              {
                signature,
                messageHash: checked.messageHash,
                blockhash: checked.blockhash,
                hintSlot: raw.slot,
              },
              now(),
            );
          if (!taken)
            return no(
              `purchase ${reserved.id} already holds this Pack's memo under another payment or wallet`,
            );
          store.observe(reserved.id, landed, now());
          return { ok: true, message: `purchase ${reserved.id} is ${store.get(reserved.id)?.payment}` };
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
    const staleRevision = (current: Purchase) =>
      input.revision !== undefined && Number(input.revision) !== current.version;

    if (action === "deliver") {
      const signature = str(input.signature);
      const card = str(input.card);
      const name = str(input.name);
      if (!p || !signature || !card || !name)
        return no("deliver needs a purchase, the sending signature, the Card and its name");
      if (staleRevision(p)) return no("the purchase has changed since the command was written");
      if (p.payment !== "paid" || p.card === "delivered" || p.resolution || !p.memo) {
        return no("only a paid, undelivered, unresolved purchase can be delivered");
      }
      const tx = await chain.transaction(signature, "finalized").catch(() => null);
      const checked = checkDelivery(tx, {
        memo: p.memo,
        card,
        wallet: p.wallet,
        feePayer: deps.template.feePayer,
      });
      if (!checked.ok) return no(`that transaction is not this purchase's delivery: ${checked.reason}`);
      return finishFor(p, () => {
        store.releaseOpening(p.id, now());
        if (store.get(p.id)?.card === "candidate") store.withdrawCandidate(p.id, now());
        const input2 = {
          address: card,
          name,
          imageUrl: undefined,
          rarity: undefined,
          insuredValue: undefined,
          openSignature: signature,
          awardJson: "{}",
        };
        store.candidate(p.id, input2, now());
        return store.deliver(p.id, checked.slot, now(), signature)
          ? { ok: true, message: `purchase ${p.id} is delivered` }
          : { ok: false, message: "the purchase changed meanwhile" };
      });
    }
    if (action === "prove") {
      const rpcUrl = str(input.rpcUrl);
      if (!p || !rpcUrl) return no("prove needs a purchase and an RPC URL");
      if (p.payment !== "accepted" || !p.signature || !p.blockhash || p.hintSlot === null) {
        return no("only an accepted payment can be proven expired");
      }
      if (staleRevision(p)) return no("the purchase has changed since the command was written");
      const rpc = chain.proofRpcFor(rpcUrl);
      let source = `operator:${hostOf(rpcUrl)}`;
      if (
        deps.genesisHash !== undefined &&
        (await rpc.genesisHash?.().catch(() => undefined)) !== deps.genesisHash
      ) {
        return no("that provider does not serve this network");
      }
      const originSlot = p.originSlot ?? (await findOrigin(rpc, p.blockhash, p.hintSlot, 2000)) ?? null;
      const payment = { signature: p.signature, blockhash: p.blockhash, originSlot };
      const result = await proveExpiry(rpc, payment);
      if (result.verdict === "unknown") return no(`no proof: ${result.why}`);
      if (result.verdict === "expired" && chain.proofRpcs().length > 1) {
        const secondUrl = str(input.rpcUrl2);
        if (!secondUrl || sameHostName(secondUrl, rpcUrl))
          return no("this server needs two providers to agree: name a second, different one as rpcUrl2");
        const second = chain.proofRpcFor(secondUrl);
        const agreed = await proveExpiry(second, payment);
        if (!sameProof(agreed, result) || !(await sameCluster([rpc, second]))) {
          return no("the second provider did not complete the same proof");
        }
        source += `+${hostOf(secondUrl)}`;
      }
      if (result.verdict === "landed") {
        const outcome = await landedOutcome(p.signature, [rpc]);
        if (!outcome)
          return no(`the payment is in slot ${result.slot} but could not be read; run the command again`);
        return finishFor(p, () => {
          store.observe(
            p.id,
            { seen: "finalized", err: outcome.err, contextSlot: result.slot, slot: result.slot },
            now(),
          );
          return {
            ok: true,
            message: `the payment landed in slot ${result.slot}: purchase ${p.id} is ${store.get(p.id)?.payment}`,
          };
        });
      }
      return finishFor(p, () => {
        if (originSlot !== null) store.setOrigin(p.id, originSlot, now());
        return store.expire(p.id, { ...result.proof, rpc: source }, now())
          ? { ok: true, message: `purchase ${p.id} is expired (${result.proof.kind} proof)` }
          : { ok: false, message: "the purchase changed meanwhile" };
      });
    }
    if (action === "refund") {
      const signature = str(input.signature);
      if (!p || !signature || !note) return no("refund needs a purchase, the refund's signature and a note");
      if (staleRevision(p)) return no("the purchase has changed since the command was written");
      if (p.payment !== "paid" || p.card === "delivered" || p.resolution)
        return no("only a paid, undelivered purchase can be refunded");
      const tx = await chain.transaction(signature, "finalized").catch(() => null);
      if (!tx || !p.mint || p.amount === null || !paidBack(tx, p.wallet, p.mint, p.amount)) {
        return no("that transaction is not a finalized payment of the pack's amount back to the Player");
      }
      return finishFor(p, () =>
        store.resolve(p.id, { kind: "refunded", signature, note }, now())
          ? { ok: true, message: `purchase ${p.id} is refunded` }
          : { ok: false, message: "the purchase changed meanwhile" },
      );
    }
    if (action === "write-off") {
      if (!p) return no("write-off needs a purchase");
      if (staleRevision(p)) return no("the purchase has changed since the command was written");
      return finishFor(p, () => {
        if (!store.resolve(p.id, { kind: "written-off", note }, now()))
          return {
            ok: false,
            message: "only an overdue, paid, undelivered purchase can be written off, with a note",
          };
        // The wallet may pay for this Pack again though no Card and no refund is on record: a person must know.
        deps.alert("released-unresolved", {
          purchase: p.id,
          wallet: p.wallet,
          signature: p.signature,
          by: "written-off",
        });
        return { ok: true, message: `purchase ${p.id} is written off` };
      });
    }
    return no(`unknown action ${action}`);
  }

  return {
    network,
    isPurchase: (messageHash: string) => store.byMessageHash(messageHash) !== undefined,
    command,
    reserve,
    submit,
    cancel,
    view,
    tickForward,
    tickChain,
    tickOpen,
    tickOrigin,
    tickProof,
    tickHousekeeping,
    tickRefunds,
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
