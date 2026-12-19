import type { Signature } from "@solana/kit";
import {
  type BuybackAvailability,
  type Card,
  CcError,
  type Machine,
  parseAvailable,
  parseBuyback,
  parseGeneratePack,
  parseMachines,
  parseOpenPack,
  parseSubmit,
} from "./cc";
import { confirmSignature, fromBase64, toBase64, transactionSignature } from "./chain";
import { CC_API, NETWORK, PACK_TYPES } from "./config";
import { SalePriceChanged } from "./errorWords";
import { holderKey } from "./holderKey";
import type { LoanRef } from "./loanRef";
import { duringSwitch } from "./originWait";
import { packInSentence } from "./packNames";
import type { Pack } from "./packs";
import type { PurchaseView } from "./purchaseView";
import { LAST_STILL_OPENING } from "./purchaseWords";
import { currentReferral } from "./referral";
import { warmCardImage } from "./rip3d/cardImage";
import { ripMark } from "./ripTiming";
import { connectionLost, SendMaybeLanded } from "./rpcRetry";
import type { AppWallet } from "./wallet/types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** GET goes straight to Collector Crypt (it sends CORS *); POST goes through our proxy route. */
async function ccGet(path: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${CC_API}${path}`);
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function ccPost(endpoint: string, payload: unknown): Promise<{ status: number; body: unknown }> {
  // In a browser the POST goes through our proxy route (no CORS); a script on the server calls Collector Crypt directly.
  const url = typeof window === "undefined" ? `${CC_API}/api/${endpoint}` : `/api/cc/${endpoint}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

export async function loadMachines(): Promise<Machine[]> {
  const { status, body } = await ccGet("/api/machines");
  if (status !== 200) throw new CcError("Could not read the pack machines", status);
  const machines = parseMachines(body);
  return PACK_TYPES.flatMap((code) => machines.filter((m) => m.code === code));
}

async function signAndSubmit(
  wallet: AppWallet,
  transactionBase64: string,
  onSigned: (signed: Uint8Array) => void | Promise<void> = () => undefined,
): Promise<string> {
  const signed = await wallet.signTransaction(fromBase64(transactionBase64));
  ripMark("signed");
  await onSigned(signed);
  return submitSigned(signed);
}

export async function submitSigned(signed: Uint8Array): Promise<string> {
  try {
    const { status, body } = await ccPost("submitTransaction", {
      signedTransaction: toBase64(signed),
      network: NETWORK,
    });
    const { signature } = parseSubmit(status, body);
    ripMark("submitted");
    await confirmSignature(signature as Signature);
    ripMark("confirmed");
    return signature;
  } catch (error) {
    throw connectionLost(error) ? new SendMaybeLanded(error) : error;
  }
}

/** A Card's Buyback Price, asked until Collector Crypt has one (it may lag the Card's delivery by seconds). */
/** How long the page waits for a Card's Buyback Price: each request, the pause before the next, and all of them. */
export const BUYBACK_WAIT = { requestMs: 5_000, gapMs: 1_000, wholeMs: 30_000 };

async function readBuyback(card: string): Promise<Extract<BuybackAvailability, { available: true }>> {
  const deadline = Date.now() + BUYBACK_WAIT.wholeMs;
  for (let attempt = 0; attempt < 20 && Date.now() < deadline; attempt++) {
    const answer = await Promise.race([
      ccGet(`/api/buyback/available?nft=${card}`),
      sleep(BUYBACK_WAIT.requestMs).then(() => undefined),
    ]);
    const availability = answer && parseAvailable(answer.status, answer.body);
    if (availability?.available) return availability;
    await sleep(BUYBACK_WAIT.gapMs);
  }
  throw new CcError("No Buyback Price is available for this Card", 404);
}

export type RipStage = "reconnecting" | "reserving" | "paying" | "confirming" | "opening" | "pricing";

export type Reveal = { card: Card; buyback: bigint; buybackEndsAt: Date | undefined; packType: string };

export const NOT_SENT = "Kasor did not send this payment.";
/** A payment Kasor refused to send: its words end with the server's short name for why, when it gave one. */
export const notSent = (error: unknown) => error instanceof Error && error.message.startsWith(NOT_SENT);
const notSentWords = (body: Json | undefined, hold?: string) => {
  const code =
    typeof body?.check === "string"
      ? body.check
      : typeof body?.code === "string"
        ? body.code
        : hold && `hold-${hold}`;
  return code && /^[\w-]{1,40}$/.test(code) ? `${NOT_SENT} Code: ${code}.` : NOT_SENT;
};
export const NOTHING_PAID = "Nothing was paid. Your pack was not bought.";
export const STILL_OPENING = "Your pack is still opening. It will appear in Your Cards.";
export const UNCONFIRMED =
  "We could not confirm this payment yet. Check Your Cards in a moment before you try again.";
export const OTHER_TAB = "A pack is already being bought in another tab. Finish it there first.";
const PRICE_CHANGED = "This pack's price has changed. Reload the page and try again.";
const PACKS_PAUSED = "Packs are paused for a moment. Nothing was paid. Try again.";

export class PackStillOpening extends Error {
  constructor(
    readonly purchaseId: string,
    readonly unconfirmed = false,
  ) {
    super(unconfirmed ? UNCONFIRMED : STILL_OPENING);
    this.name = "PackStillOpening";
  }
}

const RESERVE_SENTENCES: Record<string, string> = {
  PURCHASE_OPEN: LAST_STILL_OPENING,
  HOLD_OPEN: OTHER_TAB,
  IN_PROGRESS: OTHER_TAB,
  ATTEMPT_OVER: PACKS_PAUSED,
  PRICE_CHANGED,
  PACKS_PAUSED,
  BUSY: PACKS_PAUSED,
  BLOCKHASH: PACKS_PAUSED,
  UPSTREAM: PACKS_PAUSED,
  PACK_TEMPLATE: PACKS_PAUSED,
  HOLD_OVER: PACKS_PAUSED,
  UNKNOWN_PACK: "This pack is not on sale right now.",
};

type Json = Record<string, unknown>;
const asJson = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});

async function packApi(
  path: string,
  init?: { method: "POST"; body: unknown },
  timeoutMs = 15_000,
  waiting?: () => void,
): Promise<{ status: number; body: Json }> {
  const holder = await holderKey();
  const payload = init ? JSON.stringify(init.body) : undefined;
  return duringSwitch(
    async () => {
      const res = await fetch(path, {
        method: init?.method ?? "GET",
        headers: { "content-type": "application/json", "x-kasor-holder": holder },
        body: payload,
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = asJson(await res.json().catch(() => ({})));
      return { status: res.status, body, code: body.code };
    },
    !init || path === "/api/cc/generatePack",
    waiting,
  );
}

const purchaseById = async (id: string, waiting?: () => void): Promise<PurchaseView | undefined> => {
  const { status, body } = await packApi(
    `/api/purchases/${id}?network=${NETWORK}`,
    undefined,
    15_000,
    waiting,
  );
  return status === 200 ? (body.purchase as PurchaseView) : undefined;
};

const cancelPurchase = (id: string) =>
  packApi("/api/purchases/cancel", { method: "POST", body: { id, network: NETWORK } }).catch(() => undefined);

const FOLLOW_MS = 240_000;
const POLL_MS = 500;

/**
 * A pack bought and opened: its Card and the purchase that paid for it. Its Buyback Price is undefined when Collector
 * Crypt had none in time: the Card is still delivered, and its screen reads the price itself.
 */
export type Ripped = Omit<Reveal, "buyback"> & {
  buyback: bigint | undefined;
  paymentSignature: string;
  purchaseId: string;
};

export const priced = (ripped: Ripped): ripped is Ripped & Reveal => ripped.buyback !== undefined;

/** Buys a pack and opens it. `fundedBy` names the Loan whose borrowed money pays for it, kept in the purchase record. */
export async function ripPack(
  wallet: AppWallet,
  pack: { code: string; price: number },
  onStage: (stage: RipStage) => void,
  {
    fundedBy,
    onCard,
    onPurchase,
    checkout,
    compose,
  }: {
    /**
     * Builds the one transaction that pays: other instructions (a swap into USDC), then the issued payment's memo and
     * transfer. When it throws, nothing was signed and the reservation is given back.
     */
    compose?: (issued: Uint8Array) => Promise<Uint8Array>;
    fundedBy?: LoanRef;
    onCard?: (card: Card) => void;
    onPurchase?: (purchaseId: string) => void;
    /** Registered Apps use their own attribution. A public checkout keeps the referral of an ordinary Rip. */
    checkout?: { id: string; kind: "public" | "app" };
  } = {},
): Promise<Ripped> {
  onStage("reserving");
  const reservation = {
    method: "POST" as const,
    body: {
      playerAddress: wallet.address,
      packType: pack.code,
      price: String(Math.round(pack.price * 1_000_000)),
      network: NETWORK,
      attempt: crypto.randomUUID(),
      checkout: checkout?.id,
      ref: checkout?.kind === "app" ? undefined : currentReferral(),
      ...(fundedBy ? { fundedBy: { card: fundedBy.card, loanNumber: String(fundedBy.loanNumber) } } : {}),
    },
  };
  let reserved: Awaited<ReturnType<typeof packApi>> | undefined;
  await holderKey();
  let reserveBy = Date.now() + 100_000;
  let refreshed = false;
  while (Date.now() < reserveBy) {
    const left = reserveBy - Date.now();
    reserved = await packApi("/api/cc/generatePack", reservation, Math.min(45_000, left), () =>
      onStage("reconnecting"),
    ).catch(() => undefined);
    if (!refreshed && reserved?.status === 409 && reserved.body.code === "RESERVATION_EXPIRED") {
      // Ending a hold says nothing about payment. A late payment still opens its Pack and supersedes a fresh hold.
      refreshed = true;
      reservation.body.attempt = crypto.randomUUID();
      reserveBy = Date.now() + 100_000;
      continue;
    }
    const cutOff = reserved?.status === 200 && typeof reserved.body.transaction !== "string";
    const again =
      cutOff ||
      reserved?.status === 429 ||
      (reserved?.status === 409 && reserved.body.code === "IN_PROGRESS");
    if (reserved && !again) break;
    reserved = undefined;
    await sleep(Math.min(7000, Math.max(0, reserveBy - Date.now())));
  }
  if (!reserved) throw new Error(PACKS_PAUSED);
  const transaction = reserved.body.transaction;
  const purchase = reserved.body.purchase as PurchaseView | undefined;
  if (reserved.status !== 200 || typeof transaction !== "string" || !purchase) {
    const sentence = RESERVE_SENTENCES[String(reserved.body.code)];
    if (sentence) throw new Error(sentence);
    parseGeneratePack(reserved.status, reserved.body);
    throw new CcError("generatePack returned no transaction", reserved.status >= 400 ? reserved.status : 502);
  }
  ripMark("pack-built");
  onPurchase?.(purchase.id);

  let signed: Uint8Array;
  try {
    const issued = fromBase64(transaction);
    const toSign = compose ? await compose(issued) : issued;
    onStage("paying");
    signed = await wallet.signTransaction(toSign);
  } catch (error) {
    void cancelPurchase(purchase.id);
    throw error;
  }
  ripMark("signed");
  onStage("confirming");

  const signedTransaction = toBase64(signed);
  for (let attempt = 0; ; attempt++) {
    const sent = await packApi(
      "/api/cc/submitTransaction",
      {
        method: "POST",
        // The server finds its own issued payment by its bytes, and a composed one by the Purchase it pays for.
        body: { signedTransaction, network: NETWORK, ...(compose ? { purchase: purchase.id } : {}) },
      },
      15_000,
      () => onStage("reconnecting"),
    ).catch(() => undefined);
    if (sent && (sent.status === 200 || sent.status === 202)) break;
    const definite = sent && (sent.status === 400 || (sent.status === 409 && sent.body.retry === false));
    const known = definite ? undefined : await purchaseById(purchase.id).catch(() => undefined);
    if (known && known.payment !== "unsigned") break;
    if (definite || (known && known.hold !== "live")) {
      void cancelPurchase(purchase.id);
      throw new Error(notSentWords(definite ? sent.body : undefined, known?.hold));
    }
    if (attempt >= 4) throw new PackStillOpening(purchase.id, true);
    await sleep(1000);
  }
  ripMark("submitted");
  return followPurchase(purchase.id, onStage, { onCard, packCode: pack.code });
}

/** Follows a purchase whose payment was sent until its Card is opened and priced. It never pays. */
export async function followPurchase(
  purchaseId: string,
  onStage: (stage: RipStage) => void,
  { onCard, packCode }: { onCard?: (card: Card) => void; packCode?: string } = {},
): Promise<Ripped> {
  const purchase = { id: purchaseId };
  let packType = packCode;
  let card: Card | undefined;
  let paymentSignature = "";
  let opening = false;
  let deadline = Date.now() + FOLLOW_MS;
  while (!card) {
    let pausedAt: number | undefined;
    const view = await purchaseById(purchase.id, () => {
      pausedAt = Date.now();
      onStage("reconnecting");
    }).catch(() => undefined);
    if (pausedAt !== undefined) {
      if (view) deadline += Date.now() - pausedAt;
      onStage(opening ? "opening" : "confirming");
    }
    if (view) {
      packType ??= view.packType ?? undefined;
      if (view.signature) paymentSignature = view.signature;
      if (view.payment === "failed" || view.payment === "expired") throw new Error(NOTHING_PAID);
      // The server keeps trying it; the screen says why it has not opened and when the money comes back.
      if (view.stuck && !view.card) throw new PackStillOpening(purchase.id);
      const confirmed =
        view.payment === "paid" ||
        ((view.chain.seen === "confirmed" || view.chain.seen === "finalized") && !view.chain.error);
      if ((confirmed || view.card) && !opening) {
        opening = true;
        ripMark("confirmed");
        onStage("opening");
      }
      if (view.card) {
        card = {
          address: view.card.address,
          name: view.card.name,
          imageUrl: view.card.imageUrl,
          insuredValue: view.card.insuredValue,
          rarity: view.card.rarity,
        };
        break;
      }
    }
    if (Date.now() > deadline) throw new PackStillOpening(purchase.id);
    await sleep(POLL_MS);
  }
  ripMark("opened");
  warmCardImage(card.imageUrl);
  onCard?.(card);

  onStage("pricing");
  const availability = await readBuyback(card.address).catch(() => undefined);
  if (availability) ripMark("priced");

  return {
    card,
    buyback: availability?.price,
    buybackEndsAt: availability?.expiresAt,
    paymentSignature,
    packType: packType ?? "",
    purchaseId: purchase.id,
  };
}

export async function ripPackDirect(
  wallet: AppWallet,
  packType: string,
  onStage: (stage: RipStage) => void,
  onCard?: (card: Card) => void,
): Promise<Reveal & { paymentSignature: string }> {
  onStage("reserving");
  const { status, body } = await ccPost("generatePack", {
    playerAddress: wallet.address,
    packType,
    turbo: false,
  });
  const generated = { ...parseGeneratePack(status, body), packType };
  ripMark("pack-built");

  onStage("paying");
  const paymentSignature = await signAndSubmit(wallet, generated.transaction, () => onStage("confirming"));

  onStage("opening");
  let card: Card | undefined;
  for (let attempt = 0; attempt < 40 && !card; attempt++) {
    const { status, body } = await ccPost("openPack", { memo: generated.memo });
    const result = parseOpenPack(status, body);
    if (result.opened) card = result.card;
    else await sleep(1500);
  }
  if (!card) throw new CcError("The vault did not open the pack in time", 504);
  ripMark("opened");
  warmCardImage(card.imageUrl);
  onCard?.(card);

  onStage("pricing");
  const availability = await readBuyback(card.address);
  ripMark("priced");

  return {
    card,
    buyback: availability.price,
    buybackEndsAt: availability.expiresAt,
    paymentSignature,
    packType: generated.packType,
  };
}

export async function prepareCardSale(wallet: AppWallet, cardAddress: string, atLeast?: bigint) {
  const { status, body } = await ccPost("buyback", {
    playerAddress: wallet.address,
    nftAddress: cardAddress,
  });
  const { transaction, refund } = parseBuyback(status, body);
  if (atLeast !== undefined && refund < atLeast) throw new SalePriceChanged(refund);
  return { transaction, refund };
}

export async function sellCard(
  wallet: AppWallet,
  cardAddress: string,
  atLeast?: bigint,
  /** Told the sale's signature once it is signed, before it is sent: a checkout window reports it then. */
  onSigned?: (signature: string) => void | Promise<void>,
): Promise<{ signature: string; refund: bigint }> {
  const { transaction, refund } = await prepareCardSale(wallet, cardAddress, atLeast);
  const signature = await signAndSubmit(wallet, transaction, (signed) =>
    onSigned?.(transactionSignature(signed)),
  );
  return { signature, refund };
}

export function refusalMessage(refusal: "empty" | "off", packName: string): string {
  const pack = packInSentence(packName);
  return refusal === "off" ? `This ${pack} is paused for now.` : `This ${pack} just sold out.`;
}

export function nextInCategory(list: readonly Pack[], code: string): Pack | undefined {
  const from = list.find((p) => p.code === code);
  if (!from) return undefined;
  const same = list.filter((p) => p.category.id === from.category.id && p.code !== code);
  return same.find((p) => p.price >= from.price) ?? same.at(-1);
}

export async function awaitVerdict(
  purchaseId: string,
  forMs = 20 * 60_000,
  everyMs = 5000,
): Promise<"nothing-paid" | "settled" | undefined> {
  const deadline = Date.now() + forMs;
  while (Date.now() < deadline) {
    const view = await purchaseById(purchaseId).catch(() => undefined);
    if (view?.payment === "failed" || view?.payment === "expired") return "nothing-paid";
    if (view?.card?.final || view?.resolution || (view?.payment === "unsigned" && view.hold !== "live"))
      return "settled";
    await sleep(everyMs);
  }
  return undefined;
}
