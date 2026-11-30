/** An error answer from Collector Crypt's API, or an answer that does not have the shape we depend on. */
export class CcError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** The message is Collector Crypt's own text (their `error` or `details`), not a sentence this app wrote. */
    readonly fromCollectorCrypt = false,
    /** The Collector Crypt call that answered: "generatePack", "openPack"... */
    readonly step?: string,
  ) {
    super(message);
    this.name = "CcError";
  }

  get machineEmpty() {
    return this.refusal !== undefined;
  }

  /**
   * The machine refused the pack before any payment: it ran out ("empty", "low") or is switched off. Only generatePack's answer
   * counts, because it comes before the payment; the same words from openPack come after one.
   */
  get refusal(): "empty" | "off" | undefined {
    if (this.step !== "generatePack") return undefined;
    if (/machine is off/i.test(this.message)) return "off";
    if (/machine is (empty|low)/i.test(this.message)) return "empty";
    return undefined;
  }
}

type Json = Record<string, unknown>;

function asObject(value: unknown, what: string): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CcError(`Unexpected ${what} response`, 502);
  }
  return value as Json;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Turn an `{error, details?, code?}` body into a CcError; return the body when it is not one. */
export function checkBody(status: number, body: unknown, what: string): Json {
  const json = asObject(body, what);
  const failed = status >= 400 || (json.success === false && str(json.error) !== undefined);
  if (failed) {
    const details = str(json.details);
    const error = str(json.error) ?? `${what} failed`;
    throw new CcError(details && details !== error ? details : error, status, str(json.code), true, what);
  }
  return json;
}

export type Machine = { code: string; name: string; price: number; instantBuyback: number };

export function parseMachines(body: unknown): Machine[] {
  const list = asObject(body, "machines").machines;
  if (!Array.isArray(list)) throw new CcError("Unexpected machines response", 502);
  return list.flatMap((item) => {
    const m = asObject(item, "machine");
    const code = str(m.code);
    if (!code || typeof m.price !== "number") return [];
    return [
      {
        code,
        name: str(m.name) ?? code,
        price: m.price,
        instantBuyback: typeof m.instantBuyback === "number" ? m.instantBuyback : 0,
      },
    ];
  });
}

export function parseGeneratePack(status: number, body: unknown): { memo: string; transaction: string } {
  const json = checkBody(status, body, "generatePack");
  const memo = str(json.memo);
  const transaction = str(json.transaction);
  if (!memo || !transaction) throw new CcError("generatePack returned no transaction", 502);
  return { memo, transaction };
}

export type SubmitResult = { signature: string; confirmationStatus: string };

export function parseSubmit(status: number, body: unknown): SubmitResult {
  const json = checkBody(status, body, "submitTransaction");
  const signature = str(json.signature);
  const confirmationStatus = str(json.confirmationStatus);
  if (!signature || !confirmationStatus) throw new CcError("submitTransaction returned no signature", 502);
  if (confirmationStatus === "submitted") {
    throw new CcError("The transaction was sent but did not confirm in time", 504);
  }
  return { signature, confirmationStatus };
}

export type Card = {
  address: string;
  name: string;
  imageUrl: string | undefined;
  insuredValue: number | undefined;
  rarity: string | undefined;
};

export type OpenPackResult =
  | { opened: false }
  | { opened: true; card: Card; transactionSignature: string | undefined };

/** `WAITING_FOR_WEBHOOK` means the payment has not been seen yet: the caller polls again. */
export function parseOpenPack(status: number, body: unknown): OpenPackResult {
  const json = asObject(body, "openPack");
  if (json.code === "WAITING_FOR_WEBHOOK") return { opened: false };
  checkBody(status, json, "openPack");
  const address = str(json.nft_address);
  const nft = asObject(json.nftWon, "openPack");
  const content = asObject(nft.content, "openPack");
  const metadata = asObject(content.metadata, "openPack");
  const name = str(metadata.name);
  if (!address || !name) throw new CcError("openPack returned no Card", 502);
  const files = Array.isArray(content.files) ? content.files : [];
  const front = files.length > 0 ? asObject(files[0], "openPack file") : {};
  const links = typeof content.links === "object" && content.links !== null ? (content.links as Json) : {};
  return {
    opened: true,
    transactionSignature: str(json.transactionSignature),
    card: {
      address,
      name,
      imageUrl: str(front.cc_cdn) ?? str(links.image) ?? str(front.uri),
      insuredValue: typeof json.insuredValue === "number" ? json.insuredValue : undefined,
      rarity: str(json.rarity),
    },
  };
}

export type BuybackAvailability =
  | { available: false }
  | { available: true; price: bigint; expiresAt: Date | undefined };

export function parseAvailable(status: number, body: unknown): BuybackAvailability {
  const json = checkBody(status, body, "buyback/available");
  if (json.available !== true) return { available: false };
  const amount = typeof json.amount === "number" || typeof json.amount === "string" ? json.amount : undefined;
  if (amount === undefined) throw new CcError("buyback/available returned no amount", 502);
  const expires = str(json.buybackExpiresAt);
  return {
    available: true,
    price: BigInt(amount),
    expiresAt: expires ? new Date(expires) : undefined,
  };
}

export function parseBuyback(status: number, body: unknown): { transaction: string; refund: bigint } {
  const json = checkBody(status, body, "buyback");
  const transaction = str(json.serializedTransaction);
  const refund = json.refundAmount;
  if (!transaction || (typeof refund !== "number" && typeof refund !== "string")) {
    throw new CcError("buyback returned no transaction", 502);
  }
  return { transaction, refund: BigInt(refund) };
}

/** The `quote` of a `POST /api/buyback` response made with a `sellerProgram`: Collector Crypt's signed offer. */
export type CustodyQuote = {
  price: string;
  expiresAt: number;
  quoteId: string;
  destinationOwner: string;
  memo: string;
  ed25519Instruction: { programId: string; data: string };
  [field: string]: unknown;
};

export function parseCustodyQuote(status: number, body: unknown): CustodyQuote {
  const json = checkBody(status, body, "buyback quote");
  const quote = asObject(json.quote, "buyback quote");
  const ed = asObject(quote.ed25519Instruction, "buyback quote");
  if (
    typeof quote.price !== "string" ||
    typeof quote.expiresAt !== "number" ||
    typeof quote.quoteId !== "string" ||
    typeof quote.destinationOwner !== "string" ||
    typeof quote.memo !== "string" ||
    typeof ed.programId !== "string" ||
    typeof ed.data !== "string"
  ) {
    throw new CcError("The buyback quote is missing fields", 502);
  }
  return quote as CustodyQuote;
}
