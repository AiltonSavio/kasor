import type { Attempt, AttemptOutcome, SplitCard } from "@kasor/sdk";
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { CcError, type CustodyQuote, parseCustodyQuote } from "@/lib/cc";
import { seatToken } from "@/lib/packSplit/seatToken";
import type { SplitContext } from "@/lib/tokenPack/community";
import { within } from "@/lib/within";
import { checkDelivery } from "../purchases/delivery";
import type { CcAnswer, PurchaseDeps } from "../purchases/service";
import { readOpenAnswer } from "../purchases/service";
import { factsOf, populationOf, quotedAnswer, readable } from "./answers";
import { ATTESTED_ANSWER, type QuestionId } from "./pricing";
import { answerOf, decidableFrom, stockQuestion } from "./questions";
import { type QuotePolicy, type VaultValue, vaultValue } from "./vaultValue";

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
  answers: {
    price: bigint;
    holder?: string;
    refunded: boolean;
    /** The token its Player signed for when they joined; none for one who named none, who plays for `context`'s. */
    token?: string;
    /** The Player's join has not been read yet, so nobody can say which token they play for. */
    tokenUnread?: boolean;
  }[];
  memo: string | undefined;
  /** A Done split's Card and the Answer it made true, as the handover wrote them on chain. */
  decided?: { card: string; answer: number };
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
  /** The Card's Vault-verified insured value, for the community's score. It decides nothing and is not sent on chain. */
  value?: VaultValue;
  /** "How rare is it?": the graded copies Collector Crypt's record gave when the Card was confirmed, null for none. */
  evidence?: { population: number | null };
};

/** What a finished Split's row is written from: a confirmation, or the Card and Answer the chain's Done Split holds. */
export type Decided = Pick<Confirmation, "answer" | "rarity" | "evidence" | "value"> & {
  card: { address: string; standard?: SplitCard["standard"] };
  deliverySignature?: string;
  /** The handover that landed. */
  handover?: string;
};

/** A handover as signed: written down before it is sent, so its outcome survives a lost answer or a restart. */
export type SplitHandover = Required<Attempt> & { view: SplitView; confirmation: Confirmation };

export type BuyTries = { count: number; nextAt: number; gaveUp: boolean };

export type SplitRunnerDeps = {
  now: () => number;
  buyTries?: { get(split: string): BuyTries | undefined; set(split: string, tries: BuyTries): void };
  alert: (event: string, detail?: Record<string, unknown>) => void;
  /** The finished splits on file. `put` keeps a split's first row. */
  outcomes: { has(split: string): boolean; put(view: SplitView, decided?: Decided): void };
  handovers: { put(handover: SplitHandover): void; all(): SplitHandover[] };
  cc: Pick<PurchaseDeps["cc"], "generatePack" | "openPack"> & {
    quote(seller: string, card: string): Promise<CcAnswer>;
    /** Collector Crypt's public record of the Card (`/cards/publicNft/<mint>`), which holds its graded population. */
    population(card: string): Promise<CcAnswer>;
  };
  chain: {
    splits(): Promise<SplitView[]>;
    buy(split: SplitView, pack: { transaction: string; memo: string }): Promise<string>;
    /** Signs the handover, tells `sending` its signature, then sends it and waits for it to land. */
    confirm(
      split: SplitView,
      confirmation: Confirmation,
      sending: (attempt: Required<Attempt>) => void,
    ): Promise<string>;
    /** What became of a handover signed earlier, from the ledger's history. */
    attempt(attempt: Required<Attempt>): Promise<AttemptOutcome>;
    refund(split: SplitView, answer: number): Promise<string>;
    reimburse(split: SplitView, answer: number): Promise<string>;
    releaseLateCard(split: SplitView, card: SplitCard): Promise<string>;
    close(split: SplitView): Promise<string>;
    deliveryTransaction(signature: string): Promise<unknown>;
    /** The pulled Card and the instruction that moves it; undefined for one no split instruction moves. */
    cardOf(card: string): Promise<SplitCard | undefined>;
    cardAt(split: SplitView, card: SplitCard): Promise<"split" | "treasury" | "unknown">;
    quotePolicy(): Promise<QuotePolicy>;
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
export const orderOf = (memo: string) => memo.slice(0, -OPEN.length);

export const BUY_TRIES = 3;
export const BUY_RETRY_MS = 60_000;
/** The longest a handover waits for the Card's signed value. */
const VALUE_WAIT_MS = 10_000;
/** The longest a handover waits for the winner's token to be read, and the time it always leaves to hand the Card over. */
const TOKEN_WAIT_MS = 120_000;
const HANDOVER_SECS = 600;
export const LATE_CARD_SECS = 7 * 86_400;

export function createSplitRunner(deps: SplitRunnerDeps) {
  const { cc, chain, outcomes, handovers } = deps;
  const buyTries = deps.buyTries ?? new Map<string, BuyTries>();
  const released = new Set<string>();
  const lost = new Set<string>();
  const unreadSince = new Map<string, number>();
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
    const answer = await cc.openPack(orderOf(split.memo));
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
      insuredValue: read.card.insuredValue,
      facts: factsOf(obj(obj(obj(answer.body)?.nftWon)?.content)?.metadata),
    };
  }

  async function proven(split: SplitView, card: string, signature: string) {
    const tx = await chain.deliveryTransaction(signature);
    if (!tx || !split.memo) return false;
    const check = checkDelivery(tx, {
      memo: orderOf(split.memo),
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

  async function signedQuote(split: SplitView, card: string) {
    const reply = await cc.quote(split.address, card);
    return parseCustodyQuote(reply.status, reply.body);
  }

  /**
   * The Card's Vault-verified value, read while the split still holds the Card: the Vault signs a Quote for its holder.
   * Only a split opened from a token page is scored. Scoring never keeps the winner from the Card: without a value in ten
   * seconds the handover goes ahead and the split stays unscored. A handover signed again keeps the value read before.
   */
  async function verifiedValue(split: SplitView, confirmation: Confirmation, stated: number | undefined) {
    const card = confirmation.card.address;
    if (!split.context?.mint) return {};
    const signed = handovers
      .all()
      .find(
        (h) =>
          h.view.address === split.address && h.confirmation.card.address === card && h.confirmation.value,
      );
    if (signed) return { value: signed.confirmation.value };
    const read = async () =>
      vaultValue({
        quote: confirmation.quote ?? (await signedQuote(split, card)),
        holder: split.address,
        card,
        stated,
        buybackBps: split.buybackBps,
        policy: await chain.quotePolicy(),
        now: Math.floor(deps.now() / 1000),
      });
    let refused: string;
    try {
      const value = await within(VALUE_WAIT_MS, read(), "the Vault's signed value took too long");
      if (!("refused" in value)) return { value };
      refused = value.refused;
    } catch (error) {
      refused = String(error);
    }
    alert(split, "split-value-unverified", { card, reason: refused });
    return {};
  }

  /** Whether to look again for the winner's token before the split goes on: its outcome is stored once, for good. */
  function awaitsToken(split: SplitView, answer: number) {
    if (!split.context || seatToken(split, answer)) return false;
    const now = deps.now();
    const since = unreadSince.get(split.address) ?? now;
    unreadSince.set(split.address, since);
    if (now - since < TOKEN_WAIT_MS && now / 1000 < split.decideDeadline - HANDOVER_SECS) return true;
    alert(split, "split-seat-token-unread", { answer });
    return false;
  }

  /** `stated`: the Card's insured value in dollars as the pull's answer gave it. */
  async function handOver(split: SplitView, decided: Confirmation, stated: number | undefined) {
    if (awaitsToken(split, decided.answer)) return;
    const confirmation = { ...decided, ...(await verifiedValue(split, decided, stated)) };
    const handover = await chain.confirm(split, confirmation, (attempt) =>
      handovers.put({ ...attempt, view: split, confirmation }),
    );
    outcomes.put(split, { ...confirmation, handover });
  }

  /** Stores the outcome of the handover of ours that landed for a split, read from the view it was signed on. */
  async function fromHandover(split: string): Promise<"stored" | "undecided" | "none"> {
    let undecided = false;
    for (const { confirmation, view, ...attempt } of handovers.all()) {
      if (view.address !== split) continue;
      const { outcome } = await chain.attempt(attempt);
      if (outcome === "landed") {
        outcomes.put(view, { ...confirmation, handover: attempt.signature });
        return "stored";
      }
      undecided ||= outcome === "unknown";
    }
    return undecided ? "undecided" : "none";
  }

  /**
   * Stores a Done split's outcome before it is closed: from the handover of ours that landed, else from the Card and
   * Answer the chain holds. False while a signed handover is still undecided.
   */
  async function outcomeStored(split: SplitView) {
    if (outcomes.has(split.address)) return true;
    const found = await fromHandover(split.address);
    if (found === "stored") return true;
    if (found === "undecided" || !split.decided) {
      alert(split, "split-outcome-pending", { undecided: found === "undecided" });
      return false;
    }
    const { card, answer } = split.decided;
    if (awaitsToken(split, answer)) return false;
    outcomes.put(split, { card: { address: card }, answer });
    return true;
  }

  /**
   * `close_split` takes any signer, so a Done split can be gone before the runner looks at it again: every signed
   * handover whose split is off the chain and has no outcome is asked about here.
   */
  async function closedElsewhere(live: SplitView[]) {
    const here = new Set(live.map((s) => s.address));
    const signedOn = new Map(handovers.all().map((h) => [h.view.address, h.view]));
    for (const [address, view] of signedOn) {
      if (here.has(address) || outcomes.has(address) || lost.has(address)) continue;
      try {
        if ((await fromHandover(address)) !== "none") continue;
        lost.add(address);
        alert(view, "split-outcome-lost");
      } catch (error) {
        alert(view, "split-step-failed", { state: "closed", error: String(error) });
      }
    }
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
    const confirmed = (confirmation: Confirmation) => handOver(split, confirmation, card.insuredValue);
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
      await confirmed({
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
      await confirmed({ answer, ...delivery });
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
    await confirmed({ answer, ...delivery, quote });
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
        outcomes.put(split);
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
        if (await outcomeStored(split)) await chain.close(split);
        return;
      case "Cancelled":
        await chain.close(split);
        return;
    }
  }

  return {
    async tick() {
      const now = Math.floor(deps.now() / 1000);
      const live = await chain.splits();
      for (const split of live) {
        try {
          await step(split, now);
        } catch (error) {
          alert(split, "split-step-failed", { state: split.state, error: String(error) });
        }
      }
      await closedElsewhere(live);
    },
  };
}
