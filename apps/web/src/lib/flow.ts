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
import { confirmSignature, fromBase64, toBase64 } from "./chain";
import { CC_API, PACK_TYPES } from "./config";
import type { Pack } from "./packs";
import { warmCardImage } from "./rip3d/cardImage";
import { ripMark } from "./ripTiming";
import {
  CONNECTION_LOST,
  connectionLost,
  DECLINED,
  FUNDS_LOST,
  GENERIC_FAILURE,
  NETWORK_BUSY,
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
    const { status, body } = await ccPost("submitTransaction", { signedTransaction: toBase64(signed) });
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
 * Where a purchase is, as the rip shows it. "paying": the purchase is built and the wallet is asked. "confirming": the wallet
 * has signed and the payment is sent, not yet known to have landed. "opening": the payment is confirmed (or the pack is known
 * to have opened) and Collector Crypt opens the pack. "pricing": the Card is known, its Buyback Price is awaited. The pack can
 * be torn from "opening" on, never before (`tearableStage`).
 */
export type RipStage = "paying" | "confirming" | "opening" | "pricing";

export type Reveal = { card: Card; buyback: bigint; buybackEndsAt: Date | undefined; packType: string };

/**
 * Rips one pack with turbo off (so the Card stays with the Player): generatePack, the wallet signs and the payment is
 * submitted, then openPack, then the Card's Buyback Price, for exactly the machine the Player chose.
 */
export async function ripPack(
  wallet: AppWallet,
  packType: string,
  onStage: (stage: RipStage) => void,
  /** The Card is known (its price is not yet): what its screen and the rip will need can start loading now. */
  onCard?: (card: Card) => void,
): Promise<Reveal & { paymentSignature: string }> {
  onStage("paying");
  const { status, body } = await ccPost("generatePack", {
    playerAddress: wallet.address,
    packType,
    turbo: false,
  });
  // Exactly the machine the Player chose: an empty one is an error for the Player, never a quiet switch to another machine.
  const generated = { ...parseGeneratePack(status, body), packType };
  ripMark("pack-built");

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
  if (error instanceof SendMaybeLanded) return error.message;
  if (walletDeclined(error)) return DECLINED;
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
  return refusal === "off" ? `This ${packName} is paused for now.` : `This ${packName} just sold out.`;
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
