import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { fromBase64 } from "../chain";
import type { PlacedOrder } from "./order";

/**
 * Programs the order transaction may call at its top level. Seen on every real build of 2026-11-24 (one $5 build checked in full,
 * a second one for the program list): the compute budget, the associated token account program, Jupiter's swap router (USDC into
 * the token the market settles in) and the prediction program's create-order instruction. Anything else, such as a token
 * approval or a SOL transfer, stops the order.
 */
export const PROGRAMS = {
  computeBudget: "ComputeBudget111111111111111111111111111111",
  associatedToken: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  swapRouter: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  predictionOrders: "3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp",
} as const;

/** The second signer on every real build: it has signed already; it is read-only and moves nothing of the Player's. */
export const KNOWN_COSIGNERS: readonly string[] = ["AJooF3xRkSx1PUC5Y9dNZHy9LMHcx5xKhPxj4iW4jepf"];

/** The most the order may pay in priority fees, in lamports (a real build paid 37,500). */
const MAX_PRIORITY_LAMPORTS = 200_000n;
const MAX_UNITS = 1_400_000n;
const MAX_INSTRUCTIONS = 8;

/** The parts of a decoded legacy or version 0 message that the checks read. Version 1 messages are not read and so are refused. */
type Compiled = {
  header: { numSignerAccounts: number; numReadonlySignerAccounts: number };
  staticAccounts: string[];
  instructions: { programAddressIndex: number; accountIndices?: number[]; data?: Uint8Array }[];
};

function decode(transactionBase64: string): {
  signatures: Record<string, Uint8Array | null>;
  message: Compiled;
} {
  const transaction = getTransactionDecoder().decode(fromBase64(transactionBase64));
  const message = getCompiledTransactionMessageDecoder().decode(
    transaction.messageBytes,
  ) as unknown as Compiled & { version: unknown };
  if (message.version !== "legacy" && message.version !== 0)
    throw new Error("A message version the checks do not read");
  return { signatures: transaction.signatures as Record<string, Uint8Array | null>, message };
}

export type OrderCheckField =
  | "transaction"
  | "signers"
  | "instructions"
  | "computeBudget"
  | "spend"
  | "order";
export type OrderCheck = { ok: true } | { ok: false; field: OrderCheckField; message: string };

/** What the Player was shown before pressing the button: their wallet and the most USDC the order may spend. */
export type ShownOrder = { owner: string; amount: bigint };

const stop = (field: OrderCheckField, message: string): OrderCheck => ({
  ok: false,
  field,
  message: `${message} Nothing was signed. The USDC you borrowed is in your wallet. Try again, or repay it.`,
});

function u64(data: Uint8Array, offset: number): bigint | undefined {
  if (data.length < offset + 8) return undefined;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true);
}

/**
 * The browser's check of the order transaction, before the wallet is asked. What it proves: the Player is the fee payer and the
 * only signer besides one known co-signer that has already signed; every top-level instruction is from one of four programs; the
 * priority fee is small; Jupiter's swap sells no more USDC than the amount shown (read from the swap's own data); and the order
 * instruction is signed by the Player and names the order, order account and position the build announced and the id it gave.
 * What it cannot prove: where the swap's route sends the tokens it buys (opaque route data and accounts held in lookup tables the
 * check does not read), what the prediction program does with the accounts it is given, and the price paid. The wallet's own
 * simulation is the Player's view of those; our protection is the program list, the amount and the named accounts.
 */
export async function checkOrderTransaction(
  transactionBase64: string,
  shown: ShownOrder,
  placed: Pick<PlacedOrder, "orderPubkey" | "orderAtaPubkey" | "positionPubkey" | "externalOrderId">,
): Promise<OrderCheck> {
  let signatures: Record<string, Uint8Array | null>;
  let message: Compiled;
  try {
    ({ signatures, message } = decode(transactionBase64));
  } catch {
    return stop("transaction", "The bet the server prepared could not be read, so it was not trusted.");
  }
  const accounts = message.staticAccounts;
  const { numSignerAccounts, numReadonlySignerAccounts } = message.header;

  // Signers: the Player pays and signs; one known co-signer may have signed already, read-only.
  if (accounts[0] !== shown.owner || numSignerAccounts < 1 || numSignerAccounts > 2) {
    return stop("signers", "The bet the server prepared is not paid and signed by your wallet alone.");
  }
  for (let i = 1; i < numSignerAccounts; i++) {
    const signature = signatures[accounts[i]];
    const readOnly = i >= numSignerAccounts - numReadonlySignerAccounts;
    if (
      !KNOWN_COSIGNERS.includes(accounts[i]) ||
      !readOnly ||
      !signature ||
      signature.every((b) => b === 0)
    ) {
      return stop("signers", "The bet the server prepared asks for a signature we do not recognise.");
    }
  }

  // Programs.
  const programOf = (i: number) => accounts[message.instructions[i].programAddressIndex];
  const allowed: string[] = Object.values(PROGRAMS);
  if (
    message.instructions.length > MAX_INSTRUCTIONS ||
    message.instructions.some((_, i) => !allowed.includes(programOf(i)))
  ) {
    return stop("instructions", "The bet the server prepared does more than place a bet.");
  }
  const ofProgram = (program: string) => message.instructions.filter((_, i) => programOf(i) === program);

  // Priority fee.
  let units: bigint | undefined;
  let price = 0n;
  for (const ix of ofProgram(PROGRAMS.computeBudget)) {
    const data = ix.data as Uint8Array;
    if (data[0] === 2 && data.length === 5)
      units = BigInt(new DataView(data.buffer, data.byteOffset).getUint32(1, true));
    else if (data[0] === 3 && data.length === 9) price = u64(data, 1) ?? 0n;
    else
      return stop("computeBudget", "The bet the server prepared sets a transaction fee we do not recognise.");
  }
  const limit = units ?? MAX_UNITS;
  if (limit > MAX_UNITS || (price * limit) / 1_000_000n > MAX_PRIORITY_LAMPORTS) {
    return stop(
      "computeBudget",
      "The bet the server prepared sets a transaction fee higher than a bet needs.",
    );
  }

  // Account creation: only the Player's own token accounts, paid by the Player.
  for (const ix of ofProgram(PROGRAMS.associatedToken)) {
    const indices = ix.accountIndices as number[];
    if (accounts[indices[0]] !== shown.owner || accounts[indices[2]] !== shown.owner) {
      return stop("instructions", "The bet the server prepared opens an account that is not yours.");
    }
  }

  // The swap: exactly one, selling no more USDC than shown. Its amount is the first number after the instruction's 8-byte tag.
  const swaps = ofProgram(PROGRAMS.swapRouter);
  const sold = swaps.length === 1 ? u64(swaps[0].data as Uint8Array, 8) : undefined;
  if (swaps.length !== 1 || sold === undefined || sold === 0n || sold > shown.amount) {
    return stop("spend", "The bet the server prepared would spend more than the amount you were shown.");
  }

  // The order: exactly one, signed by the Player, naming what the build announced.
  const orders = ofProgram(PROGRAMS.predictionOrders);
  const order = orders.length === 1 ? orders[0] : undefined;
  const named = (order?.accountIndices as number[] | undefined)?.map((i) => accounts[i]) ?? [];
  const announced = [placed.orderPubkey, placed.orderAtaPubkey, placed.positionPubkey];
  const text = order ? new TextDecoder("latin1").decode(order.data as Uint8Array) : "";
  if (
    !order ||
    !named.includes(shown.owner) ||
    announced.some((a) => !a || !named.includes(a)) ||
    !placed.externalOrderId ||
    !text.includes(placed.externalOrderId)
  ) {
    return stop("order", "The bet the server prepared is not for the order it described.");
  }
  return { ok: true };
}

const TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];

/**
 * The claim transaction, checked on what is known: the Player pays and signs, any second signer is the known co-signer, and every
 * top-level instruction is from a program an order or a payout needs. Not checked, because no claim build has been read (it needs a
 * winning position): the amounts and the accounts inside the claim.
 */
export function checkClaimTransaction(transactionBase64: string, owner: string): OrderCheck {
  try {
    const { signatures, message } = decode(transactionBase64);
    const accounts = message.staticAccounts;
    const { numSignerAccounts, numReadonlySignerAccounts } = message.header;
    if (accounts[0] !== owner || numSignerAccounts < 1 || numSignerAccounts > 2) {
      return stop("signers", "The claim the server prepared is not paid and signed by your wallet alone.");
    }
    for (let i = 1; i < numSignerAccounts; i++) {
      const signature = signatures[accounts[i]];
      if (
        !KNOWN_COSIGNERS.includes(accounts[i]) ||
        i < numSignerAccounts - numReadonlySignerAccounts ||
        !signature
      ) {
        return stop("signers", "The claim the server prepared asks for a signature we do not recognise.");
      }
    }
    const allowed: string[] = [...Object.values(PROGRAMS), ...TOKEN_PROGRAMS];
    if (
      message.instructions.length > MAX_INSTRUCTIONS ||
      message.instructions.some((ix) => !allowed.includes(accounts[ix.programAddressIndex]))
    ) {
      return stop("instructions", "The claim the server prepared does more than claim.");
    }
    return { ok: true };
  } catch {
    return stop("transaction", "The claim the server prepared could not be read, so it was not trusted.");
  }
}

/**
 * A Forecast round's transaction, for when rounds are switched on. No round build has ever succeeded for us, so this is written from
 * the docs (the order is a swap of USDC into the round's outcome token, sent through `/execute`) and not from a real transaction:
 * the Player pays and signs alone, the programs are the compute budget, the token programs and the swap router, and one swap sells no
 * more USDC than shown. Check it against the first real build before the switch goes on.
 */
export function checkRoundTransaction(transactionBase64: string, shown: ShownOrder): OrderCheck {
  try {
    const { message } = decode(transactionBase64);
    const accounts = message.staticAccounts;
    if (accounts[0] !== shown.owner || message.header.numSignerAccounts !== 1) {
      return stop("signers", "The bet the server prepared is not paid and signed by your wallet alone.");
    }
    const allowed: string[] = [
      PROGRAMS.computeBudget,
      PROGRAMS.associatedToken,
      PROGRAMS.swapRouter,
      ...TOKEN_PROGRAMS,
    ];
    if (
      message.instructions.length > MAX_INSTRUCTIONS ||
      message.instructions.some((ix) => !allowed.includes(accounts[ix.programAddressIndex]))
    ) {
      return stop("instructions", "The bet the server prepared does more than place a bet.");
    }
    const swaps = message.instructions.filter(
      (ix) => accounts[ix.programAddressIndex] === PROGRAMS.swapRouter,
    );
    const sold = swaps.length === 1 ? u64(swaps[0].data as Uint8Array, 8) : undefined;
    if (sold === undefined || sold === 0n || sold > shown.amount) {
      return stop("spend", "The bet the server prepared would spend more than the amount you were shown.");
    }
    return { ok: true };
  } catch {
    return stop("transaction", "The bet the server prepared could not be read, so it was not trusted.");
  }
}
