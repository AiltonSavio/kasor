import type { SplitCard } from "@kasor/sdk";
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { CcError, type CustodyQuote, parseCustodyQuote } from "@/lib/cc";
import type { SplitContext } from "@/lib/tokenPack/community";
import { checkDelivery } from "../purchases/delivery";
import type { CcAnswer, PurchaseDeps } from "../purchases/service";
import { readOpenAnswer } from "../purchases/service";
import { factsOf, populationOf, quotedAnswer, readable } from "./answers";
import { ATTESTED_ANSWER, type QuestionId } from "./pricing";
import { answerOf, decidableFrom, stockQuestion } from "./questions";

export type SplitStateName = "Open" | "Full" | "Paid" | "Done" | "Refunding" | "Reimbursed" | "Cancelled";

export type SplitView = {
  context?: SplitContext;
  address: string;
  id: bigint;
  state: SplitStateName;
  machine: string | undefined;
  question: QuestionId | undefined;
  bounds: bigint[];
  /** "How rare is it?": the cuts its record holds, which the split's question hash covers. */
  cuts?: number[] | undefined;
  buybackBps: number;
  ccFeePayer: string;
  pot: bigint;
  answers: { price: bigint; holder?: string; refunded: boolean }[];
  memo: string | undefined;
  joinDeadline: number;
  buyDeadline: number;
  decideDeadline: number;
};

export type Confirmation = {
  /** Display metadata from the pull. It never decides the winning seat. */
  rarity?: string;
  answer: number;
  card: SplitCard;
  deliverySignature: string;
  quote?: CustodyQuote;
  /** "How rare is it?": the graded copies Collector Crypt's record gave when the Card was confirmed, null for none. */
  evidence?: { population: number | null };
};

export type BuyTries = { count: number; nextAt: number; gaveUp: boolean };

export type SplitRunnerDeps = {
  now: () => number;
  buyTries?: { get(split: string): BuyTries | undefined; set(split: string, tries: BuyTries): void };
  alert: (event: string, detail?: Record<string, unknown>) => void;
  cc: Pick<PurchaseDeps["cc"], "generatePack" | "openPack"> & {
    quote(seller: string, card: string): Promise<CcAnswer>;
    /** Collector Crypt's public record of the Card (`/cards/publicNft/<mint>`), which holds its graded population. */
    population(card: string): Promise<CcAnswer>;
  };
  chain: {
    splits(): Promise<SplitView[]>;
    buy(split: SplitView, pack: { transaction: string; memo: string }): Promise<string>;
    confirm(split: SplitView, confirmation: Confirmation): Promise<string>;
    refund(split: SplitView, answer: number): Promise<string>;
    reimburse(split: SplitView, answer: number): Promise<string>;
    releaseLateCard(split: SplitView, card: SplitCard): Promise<string>;
    close(split: SplitView): Promise<string>;
    deliveryTransaction(signature: string): Promise<unknown>;
    /** The pulled Card and the instruction that moves it; undefined for one no split instruction moves. */
    cardOf(card: string): Promise<SplitCard | undefined>;
    cardAt(split: SplitView, card: SplitCard): Promise<"split" | "treasury" | "unknown">;
  };
};

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : undefined);
/**
 * Collector Crypt's answers name a pack by `cc-<uuid>`, and `openPack` takes that; the memo written on chain, which the
 * split keeps as a 44-byte prefix, adds ":open" and may also carry the signed terms.
 */
const OPEN = ":open";

export const BUY_TRIES = 3;
export const BUY_RETRY_MS = 60_000;
export const LATE_CARD_SECS = 7 * 86_400;

export function createSplitRunner(deps: SplitRunnerDeps) {
  const { cc, chain } = deps;
  const buyTries = deps.buyTries ?? new Map<string, BuyTries>();
  const released = new Set<string>();
  const said = new Map<string, string>();
  const alert = (split: SplitView, event: string, detail: Record<string, unknown> = {}) => {
    const key = `${split.address}|${event}`;
    const text = JSON.stringify(detail, (_, v) => (typeof v === "bigint" ? v.toString() : v));
    if (said.get(key) === text) return;
    said.set(key, text);
    deps.alert(event, { split: split.id, ...detail });
  };
  const owed = (split: SplitView) =>
    split.answers.flatMap((a, i) => (a.holder !== undefined && !a.refunded ? [i] : []));

  async function payEach(split: SplitView, pay: (split: SplitView, answer: number) => Promise<string>) {
    for (const answer of owed(split)) {
      try {
        await pay(split, answer);
      } catch (error) {
        alert(split, "split-step-failed", { state: split.state, answer, error: String(error) });
      }
    }
  }

  async function buy(split: SplitView) {
    if (!split.machine) {
      alert(split, "split-unknown", { step: "buy" });
      return;
    }
    const tried = buyTries.get(split.address) ?? { count: 0, nextAt: 0, gaveUp: false };
    if (tried.count >= BUY_TRIES) {
      if (!tried.gaveUp) alert(split, "split-buy-given-up", { tries: tried.count });
      buyTries.set(split.address, { ...tried, gaveUp: true });
      return;
    }
    if (deps.now() < tried.nextAt) return;
    buyTries.set(split.address, { count: tried.count + 1, nextAt: deps.now() + BUY_RETRY_MS, gaveUp: false });
    const answer = await cc.generatePack(split.address, split.machine);
    const body = obj(answer.body);
    const transaction = str(body?.transaction);
    const memo = str(body?.memo);
    if (answer.status >= 400 || !transaction || !memo) {
      alert(split, "split-pack-refused", { status: answer.status });
      return;
    }
    // The program verifies this exact second instruction against the signed message.
    const tx = getTransactionDecoder().decode(Buffer.from(transaction, "base64"));
    const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    const payment =
      message.version === "legacy" ? Buffer.from(message.instructions[1]?.data ?? []).toString("utf8") : "";
    const prefix = `${memo}${OPEN}`;
    if (payment !== prefix && !payment.startsWith(`${prefix}:`)) {
      alert(split, "split-pack-refused", { status: answer.status });
      return;
    }
    await chain.buy(split, { transaction, memo: payment });
  }

  async function delivered(split: SplitView) {
    if (!split.memo) return undefined;
    const answer = await cc.openPack(split.memo.slice(0, -OPEN.length));
    const read = readOpenAnswer(answer.status, answer.body);
    if (read.kind === "waiting") return undefined;
    if (read.kind === "bad") {
      alert(split, "split-open-bad", { fields: read.fields });
      return undefined;
    }
    return {
      card: read.card.address,
      rarity: read.card.rarity,
      deliverySignature: read.card.openSignature,
      facts: factsOf(obj(obj(obj(answer.body)?.nftWon)?.content)?.metadata),
    };
  }

  async function proven(split: SplitView, card: string, signature: string) {
    const tx = await chain.deliveryTransaction(signature);
    if (!tx || !split.memo) return false;
    const check = checkDelivery(tx, {
      memo: split.memo.slice(0, -OPEN.length),
      card,
      wallet: split.address,
      feePayer: split.ccFeePayer,
    });
    if (!check.ok) {
      alert(split, "split-delivery-unproven", { card, reason: check.reason });
      return false;
    }
    return true;
  }

  /** The Card as the instruction that moves it names it, or why the split cannot hand it over. */
  async function movable(split: SplitView, card: string) {
    const held = await chain.cardOf(card);
    if (!held) alert(split, "split-card-unsupported", { card });
    return held;
  }

  async function confirm(split: SplitView) {
    if (!split.question) {
      alert(split, "split-unknown", { step: "confirm" });
      return;
    }
    const card = await delivered(split);
    if (!card) return;
    const { card: address, deliverySignature } = card;
    if (!(await proven(split, address, deliverySignature))) return;
    const held = await movable(split, address);
    if (!held) return;
    const delivery = { card: held, deliverySignature, rarity: card.rarity };
    const stocked = stockQuestion(split.question);
    if (stocked) {
      if (stocked.answers.kind === "cut" && !split.cuts) {
        alert(split, "split-unknown", { step: "confirm" });
        return;
      }
      if (!decidableFrom(stocked, card.facts)) {
        alert(split, "split-card-unreadable", { card: address });
        return;
      }
      let population: number | null = null;
      if (stocked.fact === "population") {
        const reply = await cc.population(address);
        if (reply.status !== 200) {
          alert(split, "split-population-unread", { card: address, status: reply.status });
          return;
        }
        population = populationOf(reply.body);
      }
      const answer = answerOf(stocked, card.facts, population, split.cuts);
      await chain.confirm(split, {
        answer,
        ...delivery,
        ...(stocked.fact === "population" ? { evidence: { population } } : {}),
      });
      return;
    }
    if (split.question === "grade" || split.question === "gen1") {
      if (!readable(split.question, card.facts)) {
        alert(split, "split-card-unreadable", { card: address });
        return;
      }
      const answer = ATTESTED_ANSWER[split.question](card.facts);
      await chain.confirm(split, { answer, ...delivery });
      return;
    }
    const reply = await cc.quote(split.address, address);
    let quote: CustodyQuote;
    try {
      quote = parseCustodyQuote(reply.status, reply.body);
    } catch (error) {
      if (!(error instanceof CcError)) throw error;
      alert(split, "split-quote-refused", { status: reply.status });
      return;
    }
    const answer = quotedAnswer(BigInt(quote.price), split.buybackBps, split.bounds);
    await chain.confirm(split, { answer, ...delivery, quote });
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
        if (released.has(split.address) || now > split.decideDeadline + LATE_CARD_SECS) return;
        const card = await delivered(split);
        if (!card) return;
        const held = await movable(split, card.card);
        if (!held) return;
        const where = await chain.cardAt(split, held);
        if (where === "split") await chain.releaseLateCard(split, held);
        if (where !== "unknown") released.add(split.address);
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
          alert(split, "split-step-failed", { state: split.state, error: String(error) });
        }
      }
    },
  };
}
