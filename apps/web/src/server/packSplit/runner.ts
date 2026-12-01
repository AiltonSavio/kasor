// The server's Pack Split runner (ticket 77, ADR 0006/0007). The chain is the record: each tick reads every split and takes
// the one step its state and deadlines allow. Only buying and confirming need the server's key; the rest are steps anyone
// may take, and the runner takes them so no Player has to.
import { CcError, type CustodyQuote, parseCustodyQuote } from "@/lib/cc";
import type { CcAnswer, PurchaseDeps } from "../purchases/service";
import { readOpenAnswer } from "../purchases/service";
import { cardFacts, quotedAnswer } from "./answers";
import { ATTESTED_ANSWER, type QuestionId } from "./pricing";

export type SplitStateName = "Open" | "Full" | "Paid" | "Done" | "Refunding" | "Reimbursed" | "Cancelled";

/** One split as the chain holds it. Times are unix seconds. */
export type SplitView = {
  address: string;
  id: bigint;
  state: SplitStateName;
  /**
   * Collector Crypt's machine code and the question, from the server's record of the split; undefined when the record is
   * missing (the chain holds only their hashes). Refunds, reimbursements and closing need neither.
   */
  machine: string | undefined;
  question: QuestionId | undefined;
  /** A value question's bounds in micro-USDC; empty for an attested one. */
  bounds: bigint[];
  buybackBps: number;
  pot: bigint;
  answers: { holder?: string; refunded: boolean }[];
  /** The pack's memo, once paid. */
  memo: string | undefined;
  joinDeadline: number;
  buyDeadline: number;
  decideDeadline: number;
};

export type Confirmation = { answer: number; card: string; deliverySignature: string; quote?: CustodyQuote };

export type SplitRunnerDeps = {
  now: () => number;
  alert: (event: string, detail?: Record<string, unknown>) => void;
  cc: Pick<PurchaseDeps["cc"], "generatePack" | "openPack"> & {
    /** `POST /api/buyback` naming the split as the seller: Collector Crypt's signed Quote for the Card it holds. */
    quote(seller: string, card: string): Promise<CcAnswer>;
  };
  /** Each action builds, sends and confirms one transaction, and throws when it does not land. */
  chain: {
    splits(): Promise<SplitView[]>;
    buy(split: SplitView, pack: { transaction: string; memo: string }): Promise<string>;
    confirm(split: SplitView, confirmation: Confirmation): Promise<string>;
    refund(split: SplitView, answer: number): Promise<string>;
    reimburse(split: SplitView, answer: number): Promise<string>;
    releaseLateCard(split: SplitView, card: string): Promise<string>;
    close(split: SplitView): Promise<string>;
  };
};

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);
/**
 * Collector Crypt's answers name a pack by `cc-<uuid>`, and `openPack` takes that; the memo written on chain, which the
 * split keeps, has ":open" after it.
 */
const OPEN = ":open";

/** How many packs a split asks Collector Crypt for before it is left to its refunds, and how far apart. */
export const BUY_TRIES = 3;
export const BUY_RETRY_MS = 60_000;

export function createSplitRunner(deps: SplitRunnerDeps) {
  const { cc, chain, alert } = deps;
  const buyTries = new Map<string, { count: number; nextAt: number; gaveUp: boolean }>();
  const owed = (split: SplitView) =>
    split.answers.flatMap((a, i) => (a.holder !== undefined && !a.refunded ? [i] : []));

  async function payEach(split: SplitView, pay: (split: SplitView, answer: number) => Promise<string>) {
    for (const answer of owed(split)) await pay(split, answer);
  }

  async function buy(split: SplitView) {
    if (!split.machine) {
      alert("split-unknown", { split: split.id, step: "buy" });
      return;
    }
    // every pack asked for stays pending on Collector Crypt's side, so a split asks at most BUY_TRIES times, a minute apart
    const tried = buyTries.get(split.address) ?? { count: 0, nextAt: 0, gaveUp: false };
    if (tried.count >= BUY_TRIES) {
      if (!tried.gaveUp) alert("split-buy-given-up", { split: split.id, tries: tried.count });
      tried.gaveUp = true;
      return;
    }
    if (deps.now() < tried.nextAt) return;
    buyTries.set(split.address, { count: tried.count + 1, nextAt: deps.now() + BUY_RETRY_MS, gaveUp: false });
    const answer = await cc.generatePack(split.address, split.machine);
    const body = obj(answer.body);
    const transaction = str(body?.transaction);
    const memo = str(body?.memo);
    if (answer.status >= 400 || !transaction || !memo) {
      alert("split-pack-refused", { split: split.id, status: answer.status });
      return;
    }
    await chain.buy(split, { transaction, memo: `${memo}${OPEN}` });
  }

  /** The Card Collector Crypt delivered for the split's pack, or undefined while it has not opened. */
  async function delivered(split: SplitView) {
    if (!split.memo) return undefined;
    const answer = await cc.openPack(split.memo.slice(0, -OPEN.length));
    const read = readOpenAnswer(answer.status, answer.body);
    if (read.kind === "waiting") return undefined;
    if (read.kind === "bad") {
      alert("split-open-bad", { split: split.id, fields: read.fields });
      return undefined;
    }
    const metadata = obj(obj(obj(obj(answer.body)?.nftWon)?.content)?.metadata);
    const attributes = Array.isArray(metadata?.attributes) ? metadata.attributes : [];
    return {
      card: read.card.address,
      deliverySignature: read.card.openSignature,
      facts: cardFacts(attributes),
    };
  }

  async function confirm(split: SplitView) {
    if (!split.question) {
      alert("split-unknown", { split: split.id, step: "confirm" });
      return;
    }
    const card = await delivered(split);
    if (!card) return;
    const { card: address, deliverySignature } = card;
    if (split.question === "grade" || split.question === "gen1") {
      const answer = ATTESTED_ANSWER[split.question](card.facts);
      await chain.confirm(split, { answer, card: address, deliverySignature });
      return;
    }
    const reply = await cc.quote(split.address, address);
    let quote: CustodyQuote;
    try {
      quote = parseCustodyQuote(reply.status, reply.body);
    } catch (error) {
      if (!(error instanceof CcError)) throw error;
      alert("split-quote-refused", { split: split.id, status: reply.status });
      return;
    }
    const answer = quotedAnswer(BigInt(quote.price), split.buybackBps, split.bounds);
    await chain.confirm(split, { answer, card: address, deliverySignature, quote });
  }

  async function step(split: SplitView, now: number) {
    switch (split.state) {
      case "Open":
        if (now > split.joinDeadline) await payEach(split, chain.refund);
        return;
      case "Full":
        if (now > split.buyDeadline) await payEach(split, chain.refund);
        else await buy(split);
        return;
      case "Refunding":
        if (owed(split).length > 0) await payEach(split, chain.refund);
        else await chain.close(split);
        return;
      case "Paid":
        if (now > split.decideDeadline) await payEach(split, chain.reimburse);
        else await confirm(split);
        return;
      case "Reimbursed": {
        const card = await delivered(split);
        if (card) await chain.releaseLateCard(split, card.card);
        return;
      }
      case "Done":
      case "Cancelled":
        await chain.close(split);
        return;
    }
  }

  return {
    async tick() {
      const now = Math.floor(deps.now() / 1000);
      for (const split of await chain.splits()) {
        try {
          await step(split, now);
        } catch (error) {
          alert("split-step-failed", { split: split.id, state: split.state, error: String(error) });
        }
      }
    },
  };
}
