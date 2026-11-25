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
import { confirmSignature, fromBase64, toBase64 } from "./chain";
import { CC_API, PACK_TYPES } from "./config";
import { warmCardImage } from "./rip3d/cardImage";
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

async function signAndSubmit(wallet: AppWallet, transactionBase64: string): Promise<string> {
  const signed = await wallet.signTransaction(fromBase64(transactionBase64));
  const { status, body } = await ccPost("submitTransaction", { signedTransaction: toBase64(signed) });
  const { signature } = parseSubmit(status, body);
  // Collector Crypt's server sent it: wait for it to confirm, which also refreshes the balance on screen.
  await confirmSignature(signature as Signature);
  return signature;
}

export type RipStage = "paying" | "opening" | "pricing";

export type Reveal = { card: Card; buyback: bigint; buybackEndsAt: Date | undefined; packType: string };

/**
 * Rips one pack with turbo off (so the Card stays with the Player): generatePack, the wallet signs and the payment is
 * submitted, then openPack, then the Card's Buyback Price. Tries the next pack type when a machine is empty.
 */
export async function ripPack(
  wallet: AppWallet,
  packTypes: string[],
  onStage: (stage: RipStage) => void,
): Promise<Reveal & { paymentSignature: string }> {
  let generated: { memo: string; transaction: string; packType: string } | undefined;
  let lastError: CcError | undefined;
  for (const packType of packTypes) {
    onStage("paying");
    const { status, body } = await ccPost("generatePack", {
      playerAddress: wallet.address,
      packType,
      turbo: false,
    });
    try {
      generated = { ...parseGeneratePack(status, body), packType };
      break;
    } catch (e) {
      if (e instanceof CcError && e.machineEmpty) {
        lastError = e;
        continue;
      }
      throw e;
    }
  }
  if (!generated) throw lastError ?? new CcError("No pack machine is open", 503);

  const paymentSignature = await signAndSubmit(wallet, generated.transaction);

  onStage("opening");
  let card: Card | undefined;
  for (let attempt = 0; attempt < 40 && !card; attempt++) {
    const { status, body } = await ccPost("openPack", { memo: generated.memo });
    const result = parseOpenPack(status, body);
    if (result.opened) card = result.card;
    else await sleep(1500);
  }
  if (!card) throw new CcError("Collector Crypt did not open the pack in time", 504);
  // The price can take a few seconds to appear; the image downloads meanwhile.
  warmCardImage(card.imageUrl);

  onStage("pricing");
  let availability: BuybackAvailability = { available: false };
  for (let attempt = 0; attempt < 20 && !availability.available; attempt++) {
    const { status, body } = await ccGet(`/api/buyback/available?nft=${card.address}`);
    availability = parseAvailable(status, body);
    if (!availability.available) await sleep(1000);
  }
  if (!availability.available) throw new CcError("No Buyback Price is available for this Card", 404);

  return {
    card,
    buyback: availability.price,
    buybackEndsAt: availability.expiresAt,
    paymentSignature,
    packType: generated.packType,
  };
}

/** A normal Collector Crypt buyback: no sellerProgram, so the API returns a transaction the Player signs. */
export async function sellCard(
  wallet: AppWallet,
  cardAddress: string,
): Promise<{ signature: string; refund: bigint }> {
  const { status, body } = await ccPost("buyback", {
    playerAddress: wallet.address,
    nftAddress: cardAddress,
  });
  const { transaction, refund } = parseBuyback(status, body);
  const signature = await signAndSubmit(wallet, transaction);
  return { signature, refund };
}

export function describeError(error: unknown): string {
  if (error instanceof CcError && error.machineEmpty) return "The pack machine is empty. Try again later.";
  if (error instanceof Error) return error.message;
  return "Something went wrong";
}

/** What to tell the Player when the pack they chose ran out between the list and the rip. */
export function emptyPackMessage(packName: string): string {
  return `The ${packName} just ran out. Choose another pack.`;
}
