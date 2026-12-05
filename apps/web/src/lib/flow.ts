import { isSolanaError, type Signature } from "@solana/kit";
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
import { confirmSignature, fromBase64, NotSent, toBase64 } from "./chain";
import { CC_API, NETWORK, PACK_TYPES } from "./config";
import { holderKey } from "./holderKey";
import { packInSentence } from "./packNames";
import type { Pack } from "./packs";
import type { PurchaseView } from "./purchaseView";
import { LAST_STILL_OPENING } from "./purchaseWords";
import { currentReferral } from "./referral";
import { warmCardImage } from "./rip3d/cardImage";
import { ripMark } from "./ripTiming";
import {
  CONNECTION_LOST,
  connectionLost,
  DECLINED,
  FUNDS_LOST,
  GENERIC_FAILURE,
  NETWORK_BUSY,
  phoneWalletFailureWords,
  rpcTurnedAway,
  SendMaybeLanded,
  walletDeclined,
} from "./rpcRetry";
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
  onSigned: () => void = () => undefined,
): Promise<string> {
  const signed = await wallet.signTransaction(fromBase64(transactionBase64));
  ripMark("signed");
  onSigned();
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

export type RipStage = "reserving" | "paying" | "confirming" | "opening" | "pricing";

export type Reveal = { card: Card; buyback: bigint; buybackEndsAt: Date | undefined; packType: string };

export const NOT_SENT = "Kasor did not send this payment.";
export const NOTHING_PAID = "Nothing was paid. Your pack was not bought.";
export const STILL_OPENING = "Your pack is still opening. It will appear in Your Cards.";
export const UNCONFIRMED =
  "We could not confirm this payment yet. Check Your Cards in a moment before you try again.";
const OTHER_TAB = "A pack is already being bought in another tab. Finish it there first.";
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
): Promise<{ status: number; body: Json }> {
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: { "content-type": "application/json", "x-kasor-holder": await holderKey() },
    body: init ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: res.status, body: asJson(await res.json().catch(() => ({}))) };
}

const purchaseById = async (id: string): Promise<PurchaseView | undefined> => {
  const { status, body } = await packApi(`/api/purchases/${id}?network=${NETWORK}`);
  return status === 200 ? (body.purchase as PurchaseView) : undefined;
};

const cancelPurchase = (id: string) =>
  packApi("/api/purchases/cancel", { method: "POST", body: { id, network: NETWORK } }).catch(() => undefined);

const FOLLOW_MS = 240_000;
const POLL_MS = 500;

export async function ripPack(
  wallet: AppWallet,
  pack: { code: string; price: number },
  onStage: (stage: RipStage) => void,
  onCard?: (card: Card) => void,
): Promise<Reveal & { paymentSignature: string; purchaseId: string }> {
  onStage("reserving");
  const reservation = {
    method: "POST" as const,
    body: {
      playerAddress: wallet.address,
      packType: pack.code,
      price: String(Math.round(pack.price * 1_000_000)),
      network: NETWORK,
      attempt: crypto.randomUUID(),
      ref: currentReferral(),
    },
  };
  let reserved: Awaited<ReturnType<typeof packApi>> | undefined;
  await holderKey();
  const reserveBy = Date.now() + 100_000;
  while (Date.now() < reserveBy) {
    const left = reserveBy - Date.now();
    reserved = await packApi("/api/cc/generatePack", reservation, Math.min(45_000, left)).catch(
      () => undefined,
    );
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

  let signed: Uint8Array;
  try {
    onStage("paying");
    signed = await wallet.signTransaction(fromBase64(transaction));
  } catch (error) {
    void cancelPurchase(purchase.id);
    throw error;
  }
  ripMark("signed");
  onStage("confirming");

  const signedTransaction = toBase64(signed);
  for (let attempt = 0; ; attempt++) {
    const sent = await packApi("/api/cc/submitTransaction", {
      method: "POST",
      body: { signedTransaction, network: NETWORK },
    }).catch(() => undefined);
    if (sent && (sent.status === 200 || sent.status === 202)) break;
    const definite = sent && (sent.status === 400 || (sent.status === 409 && sent.body.retry === false));
    const known = definite ? undefined : await purchaseById(purchase.id).catch(() => undefined);
    if (known && known.payment !== "unsigned") break;
    if (definite || (known && known.hold !== "live")) {
      void cancelPurchase(purchase.id);
      throw new Error(NOT_SENT);
    }
    if (attempt >= 4) throw new PackStillOpening(purchase.id, true);
    await sleep(1000);
  }
  ripMark("submitted");

  let card: Card | undefined;
  let paymentSignature = "";
  let opening = false;
  const deadline = Date.now() + FOLLOW_MS;
  while (!card) {
    const view = await purchaseById(purchase.id).catch(() => undefined);
    if (view) {
      if (view.signature) paymentSignature = view.signature;
      if (view.payment === "failed" || view.payment === "expired") throw new Error(NOTHING_PAID);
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
  let availability: BuybackAvailability = { available: false };
  for (let attempt = 0; attempt < 20 && !availability.available; attempt++) {
    const { status, body } = await ccGet(`/api/buyback/available?nft=${card.address}`);
    availability = parseAvailable(status, body);
    if (!availability.available) await sleep(1000);
  }
  if (!availability.available) throw new CcError("No Buyback Price is available for this Card", 404);
  ripMark("priced");

  return {
    card,
    buyback: availability.price,
    buybackEndsAt: availability.expiresAt,
    paymentSignature,
    packType: pack.code,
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
  if (!card) throw new CcError("Collector Crypt did not open the pack in time", 504);
  ripMark("opened");
  warmCardImage(card.imageUrl);
  onCard?.(card);

  onStage("pricing");
  let availability: BuybackAvailability = { available: false };
  for (let attempt = 0; attempt < 20 && !availability.available; attempt++) {
    const { status, body } = await ccGet(`/api/buyback/available?nft=${card.address}`);
    availability = parseAvailable(status, body);
    if (!availability.available) await sleep(1000);
  }
  if (!availability.available) throw new CcError("No Buyback Price is available for this Card", 404);
  ripMark("priced");

  return {
    card,
    buyback: availability.price,
    buybackEndsAt: availability.expiresAt,
    paymentSignature,
    packType: generated.packType,
  };
}

export class SalePriceChanged extends Error {
  constructor(readonly offered: bigint) {
    super(
      "Collector Crypt's price for this Card has changed. Nothing was sold. Check the new price and try again.",
    );
    this.name = "SalePriceChanged";
  }
}

export async function sellCard(
  wallet: AppWallet,
  cardAddress: string,
  atLeast?: bigint,
): Promise<{ signature: string; refund: bigint }> {
  const { status, body } = await ccPost("buyback", {
    playerAddress: wallet.address,
    nftAddress: cardAddress,
  });
  const { transaction, refund } = parseBuyback(status, body);
  if (atLeast !== undefined && refund < atLeast) throw new SalePriceChanged(refund);
  const signature = await signAndSubmit(wallet, transaction);
  return { signature, refund };
}

function foreignError(error: unknown): boolean {
  return (
    !(error instanceof Error) ||
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    error instanceof RangeError ||
    error instanceof ReferenceError ||
    (typeof DOMException !== "undefined" && error instanceof DOMException) ||
    isSolanaError(error)
  );
}

export const TOO_MANY = "Too many requests right now. Wait a moment and try again.";

export const COLLECTOR_TROUBLE = "Collector Crypt did not answer properly. Try again in a moment.";

const CC_DEVELOPER_STRING =
  /^(unexpected\b|(generatePack|submitTransaction|openPack|buyback)[\w/]*\s+(failed|returned no|response))/i;

/** The words for a failure this app can name; undefined for one it cannot (a thrown value, a browser or RPC error). */
export function knownErrorWords(error: unknown): string | undefined {
  if (error instanceof NotSent) return knownErrorWords(error.cause);
  if (error instanceof SendMaybeLanded) return error.message;
  if (walletDeclined(error)) return DECLINED;
  const phoneWords = phoneWalletFailureWords(error);
  if (phoneWords) return phoneWords;
  if (error instanceof CcError && error.machineEmpty) return "The pack machine is empty. Try again later.";
  if (rpcTurnedAway(error)) return NETWORK_BUSY;
  if (connectionLost(error)) return CONNECTION_LOST;
  if (error instanceof CcError && error.status === 429) return TOO_MANY;
  if (error instanceof CcError && (CC_DEVELOPER_STRING.test(error.message) || error.fromCollectorCrypt)) {
    if (error.fromCollectorCrypt) console.error(error.message);
    return COLLECTOR_TROUBLE;
  }
  return foreignError(error) ? undefined : (error as Error).message;
}

export function describeError(error: unknown): string {
  const known = knownErrorWords(error);
  if (known !== undefined) return known;
  console.error(error);
  return GENERIC_FAILURE;
}

export function describeFundsError(error: unknown): string {
  return error instanceof SendMaybeLanded ? FUNDS_LOST : describeError(error);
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
