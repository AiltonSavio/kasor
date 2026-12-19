import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { composePackPayment, MEMO_PROGRAM } from "./composedPayment";
import { loadLookupTables } from "./lookupTable";
import { fitSwap, SwapTooLarge } from "./swapFit";
import { COMPUTE_BUDGET, type SwapQuote, SwapRefused, swapInstructions } from "./tokenSwap";
import { TransactionTooLarge } from "./txs";

/** Builds, from the payment the vault issued for a Pack, the one transaction the wallet signs. */
export type Compose = (issued: Uint8Array) => Promise<Uint8Array>;

const SWITCH = "kasor:one-approval";

/**
 * One approval is offered only where this browser was switched to it, until it is proven with a real Pack. A page
 * opened with `one-approval=1` in its address switches this browser on, and `one-approval=0` off: a phone browser has
 * no console to set it with.
 */
export function oneApprovalOn(
  search: string = globalThis.location?.search ?? "",
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined = globalThis.localStorage,
) {
  try {
    const asked = new URLSearchParams(search).get("one-approval");
    if (asked === "1") storage?.setItem(SWITCH, "1");
    if (asked === "0") storage?.removeItem(SWITCH);
    return storage?.getItem(SWITCH) === "1";
  } catch {
    return false;
  }
}

type Deps = {
  swapInstructions: typeof swapInstructions;
  loadLookupTables: typeof loadLookupTables;
};

const live: Deps = {
  swapInstructions,
  loadLookupTables,
};

export const TABLE_UNREADABLE = "The swap's route could not be read. Nothing was paid. Try again.";

/** The swap of `quote` in front of whatever payment the vault issues: one transaction, one signature. */
export function composer(quote: SwapQuote, player: Address, deps: Deps = live): Compose {
  return async (issued) => {
    const swap = await deps.swapInstructions(quote, player);
    const lookupTables = await deps.loadLookupTables(swap.tables).catch((error: unknown) => {
      throw new SwapRefused(error instanceof Error ? error.message : TABLE_UNREADABLE);
    });
    return composePackPayment({
      issued,
      player,
      front: swap.instructions,
      computeUnits: swap.computeUnits,
      unitPrice: swap.unitPrice,
      lookupTables,
    });
  };
}

const SHAPE_FEE_PAYER = address("11111111111111111111111111111112");
const SHAPE_TREASURY = address("11111111111111111111111111111113");
const SHAPE_BLOCKHASH = "11111111111111111111111111111111" as Blockhash;
/** Longer than any memo the vault has issued (118 bytes), so a swap that fits beside the shape fits beside the Pack. */
const SHAPE_MEMO_BYTES = 140;

/**
 * A payment of the vault's shape for this wallet, to measure a swap against before any Pack is reserved: the same
 * instructions and account count as an issued payment, a memo no shorter, and no Pack behind it.
 */
export async function paymentShape(player: Address, mint: Address, price: bigint): Promise<Uint8Array> {
  const [source] = await findAssociatedTokenPda({ owner: player, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint });
  const transfer = new Uint8Array(10);
  transfer[0] = 12;
  new DataView(transfer.buffer).setBigUint64(1, price, true);
  transfer[9] = 6;
  const budget = address(COMPUTE_BUDGET);
  const instructions: Instruction[] = [
    { programAddress: budget, data: Uint8Array.from([2, 0, 0, 0, 0]) },
    { programAddress: address(MEMO_PROGRAM), data: new Uint8Array(SHAPE_MEMO_BYTES).fill(0x63) },
    {
      programAddress: TOKEN_PROGRAM_ADDRESS,
      data: transfer,
      accounts: [
        { address: source, role: AccountRole.WRITABLE },
        { address: mint, role: AccountRole.READONLY },
        { address: SHAPE_TREASURY, role: AccountRole.WRITABLE },
        { address: player, role: AccountRole.READONLY_SIGNER },
        { address: player, role: AccountRole.READONLY_SIGNER },
      ],
    },
    { programAddress: budget, data: Uint8Array.from([3, 0, 0, 0, 0, 0, 0, 0, 0]) },
  ];
  const message = pipe(
    createTransactionMessage({ version: "legacy" }),
    (m) => setTransactionMessageFeePayer(SHAPE_FEE_PAYER, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: SHAPE_BLOCKHASH, lastValidBlockHeight: 0n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

/** The swap could not be measured (its instructions or tables were not read): nothing was learned about its size. */
class Unmeasured extends Error {}

/**
 * The quote a Pack is paid with, and whether its swap shares one transaction with the Pack's payment. Routes are tried
 * widest first; when none fits, or the swap cannot be measured, the unrestricted quote stands and the payment takes two
 * approvals. A quote that is refused is refused here as it would be for two.
 */
export async function fitPackSwap(
  pack: { player: Address; mint: Address; price: bigint },
  quote: (maxAccounts?: number) => Promise<SwapQuote>,
  deps: Deps = live,
): Promise<{ quote: SwapQuote; single: boolean; unread?: true }> {
  const shape = await paymentShape(pack.player, pack.mint, pack.price);
  try {
    const fit = await fitSwap<number>("the Pack", {
      quote,
      build: (candidate) =>
        composer(
          candidate,
          pack.player,
          deps,
        )(shape).catch((error: unknown) => {
          throw error instanceof TransactionTooLarge ? error : new Unmeasured();
        }),
    });
    return { quote: fit.quote, single: true };
  } catch (error) {
    if (!(error instanceof SwapTooLarge) && !(error instanceof Unmeasured)) throw error;
    const unread = error instanceof Unmeasured ? { unread: true as const } : {};
    return { quote: await quote(), single: false, ...unread };
  }
}
