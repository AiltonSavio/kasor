import {
  getJoinSplitInstructionDataDecoder,
  JOIN_SPLIT_DISCRIMINATOR,
  KASOR_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import { type Address, getBase58Encoder, type Rpc, type Signature, type SolanaRpcApi } from "@solana/kit";
import { MEMO_PROGRAM } from "@/lib/composedPayment";
import { seatMemoToken } from "@/lib/packSplit/seatToken";
import { within } from "@/lib/within";

/** The most transactions one look at a Split reads: the rest wait for the next look, seconds later. */
const READS_AT_ONCE = 20;
/** The signatures the network lists at once, and the most lists one look asks for. */
const PAGE = 1_000;
const PAGES = 5;
const WAIT_MS = 5_000;

type Seat = { split: Address; holder: string; answer: number };
/** An instruction as `jsonParsed` gives it: a memo comes parsed to its text, Kasor's as accounts and data. */
type Instruction = { programId: string; accounts?: readonly string[]; data?: string; parsed?: unknown };
type Joined = Seat & { memos: unknown[] };

/** The Seats a transaction took, each with the memos of that same transaction, which its Player signed whole. */
function joinsIn(tx: unknown): Joined[] {
  const { transaction, meta } = tx as {
    transaction: { message: { instructions: readonly Instruction[] } };
    meta: { innerInstructions?: readonly { instructions: readonly Instruction[] }[] | null } | null;
  };
  const outer = transaction.message.instructions;
  const memos = outer.filter((i) => i.programId === MEMO_PROGRAM).map((i) => i.parsed);
  const inner = (meta?.innerInstructions ?? []).flatMap((i) => i.instructions);
  return [...outer, ...inner].flatMap(({ programId, accounts, data }) => {
    if (programId !== KASOR_PROGRAM_ADDRESS || !accounts || !data) return [];
    const bytes = getBase58Encoder().encode(data);
    if (!JOIN_SPLIT_DISCRIMINATOR.every((byte, i) => bytes[i] === byte)) return [];
    // `join_split` takes the Player first and the Split fourth.
    const [holder, , , split] = accounts;
    const { answer } = getJoinSplitInstructionDataDecoder().decode(bytes);
    return [{ holder, split: split as Address, answer, memos }];
  });
}

/**
 * Reads the token each Player signed for when they took their Seat (ADR 0033). A Seat is taken once, so an answer is kept
 * while its Split is live: the mint, or null when that Player's own join names no token.
 */
export function seatTokens({
  rpc,
  isToken,
}: {
  rpc: Rpc<SolanaRpcApi>;
  /** Whether an address is a token's. Throws when it cannot be told now. */
  isToken: (mint: string) => Promise<boolean>;
}) {
  type Looked = { read: Set<string>; joins: Joined[]; tokens: Map<string, string | null> };
  const splits = new Map<string, Looked>();

  /** The Split's transactions, the newest first. */
  async function historyOf(split: Address) {
    const all: { signature: Signature; err: unknown }[] = [];
    for (let page = 0; page < PAGES; page++) {
      const before = all.at(-1)?.signature;
      const listed = await rpc
        .getSignaturesForAddress(split, { commitment: "confirmed", limit: PAGE, ...(before && { before }) })
        .send();
      all.push(...listed);
      if (listed.length < PAGE) break;
    }
    return all;
  }

  async function look(split: Address, held: Looked) {
    const unread = (await historyOf(split)).filter((h) => h.err === null && !held.read.has(h.signature));
    // Anyone can send the Split transactions. From both ends, those sent before a join or after it do not hide it.
    const half = READS_AT_ONCE / 2;
    const fresh =
      unread.length <= READS_AT_ONCE ? unread : [...unread.slice(0, half), ...unread.slice(-half)];
    // One that cannot be read now is asked for again, and never costs what the others said.
    await Promise.allSettled(
      fresh.map(async ({ signature }) => {
        const tx = await rpc
          .getTransaction(signature, {
            commitment: "confirmed",
            encoding: "jsonParsed",
            maxSupportedTransactionVersion: 0,
          })
          .send();
        // Listed before it can be read: the next look asks again.
        if (!tx || held.read.has(signature)) return;
        held.joins.push(...joinsIn(tx));
        held.read.add(signature);
      }),
    );
  }

  async function tokenOf({ split, holder, answer }: Seat, held: Looked) {
    const join = held.joins.find((j) => j.split === split && j.holder === holder && j.answer === answer);
    if (!join) return undefined;
    const named = join.memos.flatMap((memo) => seatMemoToken(memo, { split, answer }) ?? []);
    return named.length === 1 && (await isToken(named[0])) ? named[0] : null;
  }

  return {
    /** The Seat's token, null when its Player named none, or undefined while that cannot be read. */
    async read(seats: Seat[]): Promise<(string | null | undefined)[]> {
      const split = seats[0]?.split;
      if (!split) return [];
      const held = splits.get(split) ?? { read: new Set(), joins: [], tokens: new Map() };
      splits.set(split, held);
      const known = (seat: Seat) => held.tokens.get(seat.holder);
      const settle = async () => {
        await look(split, held);
        await Promise.all(
          seats.map(async (seat) => {
            if (known(seat) !== undefined) return;
            const token = await tokenOf(seat, held);
            if (token !== undefined) held.tokens.set(seat.holder, token);
          }),
        );
      };
      if (seats.some((seat) => known(seat) === undefined))
        await within(WAIT_MS, settle(), "the Seats' tokens took too long").catch(() => undefined);
      return seats.map(known);
    },
    /** Forgets every Split but these. */
    keep(live: readonly string[]) {
      for (const split of splits.keys()) if (!live.includes(split)) splits.delete(split);
    },
  };
}
