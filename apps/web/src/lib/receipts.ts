import { NETWORK } from "./config";
import { isSignature } from "./explorer";

/** The transactions behind a Card's screens that this app sent and confirmed. */
export type ReceiptKind = "purchase" | "sale" | "borrow" | "repay" | "giveup" | "takeback" | "collect";
export type Receipt = { signature: string; network: "mainnet" | "devnet" };

const key = (card: string, kind: ReceiptKind) => `card-margin:tx:${card}:${kind}`;

/** Remembers a confirmed transaction's signature in this browser, for the screen that shows its result. A stand-in has none and saves nothing. */
export function saveReceipt(
  card: string,
  kind: ReceiptKind,
  signature: string | undefined,
  network: Receipt["network"] = NETWORK === "mainnet" ? "mainnet" : "devnet",
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  if (!isSignature(signature)) return;
  try {
    storage.setItem(key(card, kind), JSON.stringify({ signature, network }));
  } catch {
    // storage can be blocked: the screen then shows no link
  }
}

export function loadReceipt(
  card: string,
  kind: ReceiptKind,
  storage: Pick<Storage, "getItem"> = localStorage,
): Receipt | undefined {
  try {
    const raw = storage.getItem(key(card, kind));
    if (!raw) return undefined;
    const r = JSON.parse(raw) as Partial<Receipt>;
    if (!isSignature(r.signature) || (r.network !== "mainnet" && r.network !== "devnet")) return undefined;
    return { signature: r.signature, network: r.network };
  } catch {
    return undefined;
  }
}
