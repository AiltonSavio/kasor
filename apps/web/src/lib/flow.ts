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
    // Collector Crypt's server sent it: wait for it to confirm, which also refreshes the balance on screen.
    await confirmSignature(signature as Signature);
    ripMark("confirmed");
    return signature;
  } catch (error) {
    // The payment had left: a dropped answer does not say it did not land.
    throw connectionLost(error) ? new SendMaybeLanded(error) : error;
  }
}

/**
 * Where a purchase is, as the rip shows it. "reserving": the Pack is requested. "paying": the wallet is asked. "confirming": the wallet
 * has signed and the payment is sent, not yet known to have landed. "opening": the payment is confirmed (or the pack is known
 * to have opened) and Collector Crypt opens the pack. "pricing": the Card is known, its Buyback Price is awaited. The pack can
 * be torn from "opening" on, never before (`tearableStage`).
 */
export type RipStage = "reserving" | "paying" | "confirming" | "opening" | "pricing";

export type Reveal = { card: Card; buyback: bigint; buybackEndsAt: Date | undefined; packType: string };

/** What a Player reads when the server refused the signed payment: all the server knows is that it did not send it. */
export const NOT_SENT = "Kasor did not send this payment.";
/** What a Player reads when the chain says the payment failed, or proves it can no longer land. */
export const NOTHING_PAID = "Nothing was paid. Your pack was not bought.";
/** What a Player reads when the rip stops waiting for a pack the server is still opening. */
export const STILL_OPENING = "Your pack is still opening. It will appear in Your Cards.";
/** What a Player reads when the server never answered the submit: no promise either way. */
export const UNCONFIRMED =
  "We could not confirm this payment yet. Check Your Cards in a moment before you try again.";
const OTHER_TAB = "A pack is already being bought in another tab. Finish it there first.";
const PRICE_CHANGED = "This pack's price has changed. Reload the page and try again.";
const PACKS_PAUSED = "Packs are paused for a moment. Nothing was paid. Try again.";

/** The rip stopped waiting, but the purchase goes on: the server opens the pack and Your Cards will show it. */
export class PackStillOpening extends Error {
  /** `unconfirmed`: the server never answered the submit, so it is not known whether it holds the payment at all. */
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
  /** The server may take 20 s for Collector Crypt alone when it reserves; every other call answers from its own record. */
  timeoutMs = 15_000,
): Promise<{ status: number; body: Json }> {
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: { "content-type": "application/json", "x-kasor-holder": await holderKey() },
    body: init ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    // a stalled answer must not hold the rip past its own deadline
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

/**
 * How long the rip follows a purchase before it tells the Player the pack will appear in Your Cards: long enough to read
 * the server's verdict on a payment that never lands, which comes about 160 s after it was accepted.
 */
const FOLLOW_MS = 240_000;
const POLL_MS = 500;

/**
 * Rips one pack. The server reserves it and checks Collector Crypt's transaction before the wallet is asked; the wallet
 * signs; the server takes the signed payment, forwards it, reads the chain and opens the pack. This only follows what
 * the server knows about the purchase, so a closed or reloaded tab loses the animation and nothing else.
 */
export async function ripPack(
  wallet: AppWallet,
  pack: { code: string; price: number },
  onStage: (stage: RipStage) => void,
  /** The Card is known (its price is not yet): what its screen and the rip will need can start loading now. */
  onCard?: (card: Card) => void,
): Promise<Reveal & { paymentSignature: string; purchaseId: string }> {
  onStage("reserving");
  // One attempt id for this tap, however many times it is sent: if an answer is lost the same reservation comes back,
  // not a second one that the first would then refuse.
  const reservation = {
    method: "POST" as const,
    body: {
      playerAddress: wallet.address,
      packType: pack.code,
      price: String(Math.round(pack.price * 1_000_000)),
      network: NETWORK,
      attempt: crypto.randomUUID(),
      // a referral code this browser keeps: the server binds it to this Purchase
      ref: currentReferral(),
    },
  };
  let reserved: Awaited<ReturnType<typeof packApi>> | undefined;
  // the server may need 20 s for Collector Crypt and as long again for the chain: keep asking for 100 s in all
  await holderKey(); // made before the clock starts: waiting for another tab's lock is not part of the 100 s
  const reserveBy = Date.now() + 100_000;
  while (Date.now() < reserveBy) {
    // no single request may outlast what is left of the 100 s
    const left = reserveBy - Date.now();
    reserved = await packApi("/api/cc/generatePack", reservation, Math.min(45_000, left)).catch(
      () => undefined,
    );
    // no answer, the server still building it, or its allowance used up by these repeats: ask again for the same
    // reservation, seven seconds apart so the repeats themselves stay inside ten a minute
    // a 200 whose body was cut off on the way is no answer either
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
    // Collector Crypt's own refusal, passed on by the server: an empty machine is an error for the Player, never a
    // quiet switch to another machine.
    parseGeneratePack(reserved.status, reserved.body);
    throw new CcError("generatePack returned no transaction", reserved.status >= 400 ? reserved.status : 502);
  }
  ripMark("pack-built");

  let signed: Uint8Array;
  try {
    onStage("paying");
    signed = await wallet.signTransaction(fromBase64(transaction));
  } catch (error) {
    // nothing was signed: the reservation is given back so Rip is free at once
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
    // no answer, or one that says try again: the server's record says whether the payment was taken
    const known = definite ? undefined : await purchaseById(purchase.id).catch(() => undefined);
    if (known && known.payment !== "unsigned") break;
    if (definite || (known && known.hold !== "live")) {
      // the server said no to these bytes, or holds the reservation ended and unpaid: it did not send them
      void cancelPurchase(purchase.id);
      throw new Error(NOT_SENT);
    }
    // Still no clear answer: the payment may have been taken. Nothing is cancelled and nothing is denied; the server's
    // record decides, and the Player is told where the pack will appear.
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
  // The price can take a few seconds to appear; the image, the Card's facts and its screen load meanwhile.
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

/**
 * The whole purchase against Collector Crypt itself, with no server of ours in between: generatePack, sign, submit,
 * openPack, price. For scripts that run on a machine with no Kasor server (the devnet end-to-end run). The app never
 * calls it: a browser's purchase goes through `ripPack`, which the server records and settles.
 */
export async function ripPackDirect(
  wallet: AppWallet,
  packType: string,
  onStage: (stage: RipStage) => void,
  /** The Card is known (its price is not yet): what its screen and the rip will need can start loading now. */
  onCard?: (card: Card) => void,
): Promise<Reveal & { paymentSignature: string }> {
  onStage("reserving");
  const { status, body } = await ccPost("generatePack", {
    playerAddress: wallet.address,
    packType,
    turbo: false,
  });
  // Exactly the machine the Player chose: an empty one is an error for the Player, never a quiet switch to another machine.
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
  // The price can take a few seconds to appear; the image, the Card's facts and its screen load meanwhile.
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

/** What a Player reads when Collector Crypt's offer for the Card is no longer the one the Sell button named. */
export class SalePriceChanged extends Error {
  constructor(readonly offered: bigint) {
    super(
      "Collector Crypt's price for this Card has changed. Nothing was sold. Check the new price and try again.",
    );
    this.name = "SalePriceChanged";
  }
}

/**
 * A normal Collector Crypt buyback: no sellerProgram, so the API returns a transaction the Player signs. `atLeast` is the price
 * the Sell button named: an offer below it is not signed, so one tap never sells a Card for less than the Player was shown.
 */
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

/** Errors the platform or a library throws, as against the sentences this app writes (plain `Error`s and its own subclasses). */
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

/** What the Player reads when a server turned a request away for being too many. */
export const TOO_MANY = "Too many requests right now. Wait a moment and try again.";

/** What the Player reads when Collector Crypt answered with something the app cannot use. */
export const COLLECTOR_TROUBLE = "Collector Crypt did not answer properly. Try again in a moment.";

/** The strings `cc.ts` throws for a malformed or failed answer ("generatePack failed", "Unexpected openPack response"...). */
const CC_DEVELOPER_STRING =
  /^(unexpected\b|(generatePack|submitTransaction|openPack|buyback)[\w/]*\s+(failed|returned no|response))/i;

/**
 * What a Player reads for a failed read or action: the app's own sentences as written, a plain one for anything else. A send
 * whose answer was lost after it left (`SendMaybeLanded`) says to look before trying again; a failure before anything was
 * signed says only that the network could not be reached.
 */
export function describeError(error: unknown): string {
  // a read before the send failed: the words are the read's own failure's
  if (error instanceof NotSent) return describeError(error.cause);
  if (error instanceof SendMaybeLanded) return error.message;
  if (walletDeclined(error)) return DECLINED;
  const phoneWords = phoneWalletFailureWords(error);
  if (phoneWords) return phoneWords;
  if (error instanceof CcError && error.machineEmpty) return "The pack machine is empty. Try again later.";
  if (rpcTurnedAway(error)) return NETWORK_BUSY;
  if (connectionLost(error)) return CONNECTION_LOST;
  if (error instanceof CcError && error.status === 429) return TOO_MANY;
  if (error instanceof CcError && (CC_DEVELOPER_STRING.test(error.message) || error.fromCollectorCrypt)) {
    // their words are for developers: the Player reads one plain sentence, the raw text goes to the console
    if (error.fromCollectorCrypt) console.error(error.message);
    return COLLECTOR_TROUBLE;
  }
  if (foreignError(error)) {
    console.error(error);
    return GENERIC_FAILURE;
  }
  return (error as Error).message;
}

/** The same for the funds buttons: what may have changed after a lost answer is the balance. */
export function describeFundsError(error: unknown): string {
  return error instanceof SendMaybeLanded ? FUNDS_LOST : describeError(error);
}

/** What the Player reads when the machine refused the pack (before any payment): sold out, or paused. */
export function refusalMessage(refusal: "empty" | "off", packName: string): string {
  const pack = packInSentence(packName);
  return refusal === "off" ? `This ${pack} is paused for now.` : `This ${pack} just sold out.`;
}

/**
 * The pack to offer instead of one that just sold out or paused: the next price up in the same category, else the nearest below.
 * Undefined when the category has no other pack.
 */
export function nextInCategory(list: readonly Pack[], code: string): Pack | undefined {
  const from = list.find((p) => p.code === code);
  if (!from) return undefined;
  const same = list.filter((p) => p.category.id === from.category.id && p.code !== code);
  return same.find((p) => p.price >= from.price) ?? same.at(-1);
}

/**
 * After a rip stopped waiting: keeps reading the Purchase until the server has settled it, so a Player who stays on the
 * page reads the outcome. "nothing-paid": the payment failed or was proven expired. "settled": the Card arrived, the
 * Purchase was resolved, or the reservation ended unpaid, so the waiting sentence no longer applies. Undefined: the
 * watch ran out with nothing decided.
 */
export async function awaitVerdict(
  purchaseId: string,
  forMs = 20 * 60_000,
  everyMs = 5000,
): Promise<"nothing-paid" | "settled" | undefined> {
  const deadline = Date.now() + forMs;
  while (Date.now() < deadline) {
    const view = await purchaseById(purchaseId).catch(() => undefined);
    if (view?.payment === "failed" || view?.payment === "expired") return "nothing-paid";
    // a Card only once its delivery is final: until then the payment under it can still fail
    if (view?.card?.final || view?.resolution || (view?.payment === "unsigned" && view.hold !== "live"))
      return "settled";
    await sleep(everyMs);
  }
  return undefined;
}
