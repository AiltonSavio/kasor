// The Expiry proof (ticket 61): "this payment did not land and no longer can", from finalized block data only.
//
// A transaction can only be processed in a block that descends from the block its blockhash names (its origin), while
// that hash is among the last 150 of the chain. So a gap-free run of finalized blocks from the origin to 161 blocks after
// it, none listing the payment's signature, settles it. The run checks itself: each block must follow the one before by
// parent slot, previous hash and height. What it cannot check is that a block's signature list is complete: that is
// trusted of the RPC, which is why the caller runs the proof on two providers before writing a verdict.
//
// If the origin's slot holds another block, or none, on the finalized chain, the origin lost to a fork and nothing that
// names its hash can ever land there. Anything short of a complete proof is "unknown" and changes nothing.

export type Block = {
  slot: number;
  blockhash: string;
  previousBlockhash: string;
  parentSlot: number;
  blockHeight: number | null;
  signatures?: string[];
};

export interface ProofRpc {
  host: string;
  transactionOutcome?(signature: string): Promise<{ err: boolean } | undefined>;
  genesisHash?(): Promise<string>;
  finalizedSlot(): Promise<number>;
  blocks(from: number, to: number): Promise<number[]>;
  block(
    slot: number,
    withSignatures: boolean,
    commitment: "confirmed" | "finalized",
  ): Promise<Block | undefined>;
}

export type ExpiryProof = {
  kind: "run" | "orphan";
  originSlot: number;
  lastSlot: number;
  lastHash: string;
  rpc: string;
};
export type ExpiryResult =
  | { verdict: "expired"; proof: ExpiryProof }
  | { verdict: "landed"; slot: number }
  | { verdict: "unknown"; why: string };

/** Blocks after the origin that must be read: the hash is usable for 150; the rest is margin for the boundary. */
export const RUN_BLOCKS = 161;
const LIST_SPAN = 250;
const FETCH_AT_ONCE = 8;

const unknown = (why: string): ExpiryResult => ({ verdict: "unknown", why });
const follows = (block: Block, previous: Block) =>
  block.parentSlot === previous.slot &&
  block.previousBlockhash === previous.blockhash &&
  typeof block.blockHeight === "number" &&
  typeof previous.blockHeight === "number" &&
  block.blockHeight === previous.blockHeight + 1;

/** Slots the origin search reads, down from just above the hint. */
export const ORIGIN_LOOKUPS = 400;
/** `resumeAt`: the slot the next turn reads first; `failed` when the read there failed, so it is read again. */
export type OriginSearch = { found: number } | { resumeAt: number; failed: boolean } | { exhausted: true };

/**
 * Reads `lookups` slots down from just above the hint for the block with this hash, from `resumeAt` if given. It stops
 * when `stop` says so after a read, and at a read that fails (a timeout, a refusal), so a slow provider costs a turn,
 * not the whole search, and a slot it could not read is read again rather than passed over.
 */
export async function searchOrigin(
  rpc: ProofRpc,
  blockhash: string,
  hintSlot: number,
  {
    resumeAt,
    lookups = ORIGIN_LOOKUPS,
    stop = () => false,
  }: { resumeAt?: number; lookups?: number; stop?: () => boolean } = {},
): Promise<OriginSearch> {
  const top = hintSlot + 2;
  const floor = Math.max(top - lookups + 1, 1);
  for (let slot = Math.min(resumeAt ?? top, top); slot >= floor; slot--) {
    let block: Block | undefined;
    try {
      block = await rpc.block(slot, false, "confirmed");
    } catch {
      return { resumeAt: slot, failed: true };
    }
    if (block?.blockhash === blockhash) return { found: slot };
    if (slot > floor && stop()) return { resumeAt: slot - 1, failed: false };
  }
  return { exhausted: true };
}

/** The whole search at once, passing over a slot it cannot read: for the operator's `prove`. */
export async function findOrigin(
  rpc: ProofRpc,
  blockhash: string,
  hintSlot: number,
  lookups = ORIGIN_LOOKUPS,
): Promise<number | undefined> {
  const top = hintSlot + 2;
  const floor = Math.max(top - lookups + 1, 1);
  for (let slot = top; slot >= floor; slot -= FETCH_AT_ONCE) {
    const batch: number[] = [];
    for (let i = 0; i < FETCH_AT_ONCE && slot - i >= floor; i++) batch.push(slot - i);
    const reads = await Promise.all(
      batch.map((s) => rpc.block(s, false, "confirmed").catch(() => undefined)),
    );
    for (const [i, block] of reads.entries()) {
      if (block?.blockhash === blockhash) return batch[i];
    }
  }
  return undefined;
}

async function proveOrphan(
  rpc: ProofRpc,
  originSlot: number,
  found: Block | undefined,
): Promise<ExpiryResult> {
  const listed = await rpc.blocks(Math.max(0, originSlot - LIST_SPAN), originSlot + LIST_SPAN);
  if (listed.includes(originSlot)) {
    if (!found) return unknown("the finalized block at the origin's slot could not be read");
    if (typeof found.blockHeight !== "number" || !found.blockhash || !found.previousBlockhash) {
      return unknown("the finalized block at the origin's slot came without its height or hashes");
    }
    return {
      verdict: "expired",
      proof: { kind: "orphan", originSlot, lastSlot: found.slot, lastHash: found.blockhash, rpc: rpc.host },
    };
  }
  const beforeSlot = listed.filter((s) => s < originSlot).at(-1);
  const afterSlot = listed.find((s) => s > originSlot);
  if (beforeSlot === undefined || afterSlot === undefined)
    return unknown("no finalized blocks either side of the origin");
  const [before, after] = await Promise.all([
    rpc.block(beforeSlot, false, "finalized"),
    rpc.block(afterSlot, false, "finalized"),
  ]);
  if (!before || !after) return unknown("a block beside the origin's slot could not be read");
  if (!follows(after, before)) return unknown("the blocks either side of the origin's slot are not linked");
  return {
    verdict: "expired",
    proof: { kind: "orphan", originSlot, lastSlot: after.slot, lastHash: after.blockhash, rpc: rpc.host },
  };
}

export async function proveExpiry(
  rpc: ProofRpc,
  payment: { signature: string; blockhash: string; originSlot: number | null },
): Promise<ExpiryResult> {
  const { originSlot } = payment;
  if (originSlot === null) return unknown("the origin block was never recorded");
  try {
    if ((await rpc.finalizedSlot()) <= originSlot)
      return unknown("the finalized chain has not reached the origin");
    const origin = await rpc.block(originSlot, false, "finalized");
    if (!origin || origin.blockhash !== payment.blockhash) return await proveOrphan(rpc, originSlot, origin);
    if (typeof origin.blockHeight !== "number") return unknown("the origin block has no height");

    let previous = origin;
    let read = 0;
    let from = originSlot + 1;
    while (read < RUN_BLOCKS) {
      const listed = (await rpc.blocks(from, from + LIST_SPAN)).slice(0, RUN_BLOCKS - read);
      if (listed.length === 0)
        return unknown("the finalized chain has not passed the blocks that could hold the payment");
      for (let i = 0; i < listed.length; i += FETCH_AT_ONCE) {
        const batch = await Promise.all(
          listed.slice(i, i + FETCH_AT_ONCE).map((slot) => rpc.block(slot, true, "finalized")),
        );
        for (const block of batch) {
          if (!block) return unknown("a block of the run could not be read");
          if (!follows(block, previous))
            return unknown(`block ${block.slot} does not follow block ${previous.slot}`);
          if (!Array.isArray(block.signatures))
            return unknown(`block ${block.slot} came without its signatures`);
          if (block.signatures.includes(payment.signature)) return { verdict: "landed", slot: block.slot };
          previous = block;
          read++;
        }
      }
      from = previous.slot + 1;
    }
    return {
      verdict: "expired",
      proof: {
        kind: "run",
        originSlot,
        lastSlot: previous.slot,
        lastHash: previous.blockhash,
        rpc: rpc.host,
      },
    };
  } catch (error) {
    return unknown(error instanceof Error ? error.message : "the RPC failed");
  }
}
