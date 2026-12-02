"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { formatDeadline, type Limits, summarise } from "@/lib/borrow";
import { tileName } from "@/lib/cardName";
import { readLimits, usdcBalance } from "@/lib/chain";
import type { Reveal } from "@/lib/flow";
import { formatOwed, formatUsdc } from "@/lib/money";
import { joinSplitWithWallet, openSplitWithWallet } from "@/lib/packSplit/client";
import { splitOffer } from "@/lib/packSplit/offer";
import { type PayOptions, type PaySource, payOptions } from "@/lib/packSplit/pay";
import { pressOnArrival } from "@/lib/packSplit/seatPress";
import type { QuestionPrices, SplitQuestionId, SplitSummary } from "@/lib/packSplit/types";
import { FILL_MINUTES, formatPrice, formatWait } from "@/lib/packSplit/view";
import type { Pack } from "@/lib/packs";
import { splitPath } from "@/lib/routes";
import { ticketPath } from "@/lib/ticketAddress";
import { useYours } from "@/lib/useYours";
import { Button } from "./Button";
import { CardImage } from "./CardImage";
import { SplitIcon } from "./SplitIcon";
import { useWallet } from "./WalletContext";

/**
 * The split screen's panel (ticket 77, mockups 1A and P1): the questions, each answer's price and share of the pack's recent pulls,
 * and one button that takes the chosen answer, joining a split that is filling with it free, else opening a new one.
 */
export function SplitPanel({
  pack,
  questions,
  filling,
  now,
}: {
  pack: Pack;
  questions: QuestionPrices[];
  /** The splits filling on this pack, and when they were read (unix seconds). */
  filling: SplitSummary[];
  now: number;
}) {
  const { wallet, openConnect } = useWallet();
  const router = useRouter();
  const [chosen, setChosen] = useState<SplitQuestionId>();
  const [answer, setAnswer] = useState<number>();
  const [balance, setBalance] = useState<bigint>();
  const [busy, setBusy] = useState(false);
  const [payPick, setPayPick] = useState<PaySource>();
  const yoursRead = useYours(wallet?.address);
  const [limits, setLimits] = useState<Limits>();
  const [limitsFailed, setLimitsFailed] = useState(false);
  const loadLimits = useCallback(() => {
    setLimitsFailed(false);
    void readLimits().then(
      (l) => setLimits(l.limits),
      () => setLimitsFailed(true),
    );
  }, []);
  useEffect(() => {
    if (wallet && !limits) loadLimits();
  }, [wallet, limits, loadLimits]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    setBalance(undefined);
    if (!wallet) return;
    void usdcBalance(wallet.address).then(setBalance, () => undefined);
  }, [wallet]);

  const question = questions.find((q) => q.id === chosen) ?? questions[0];
  if (!question) {
    return (
      <div className="split-panel">
        <p className="muted">This pack can't be split right now.</p>
      </div>
    );
  }
  const offer = splitOffer({ prices: question, open: filling, me: wallet?.address, now });
  const firstFree = offer.answers.findIndex((a) => !a.taken);
  const picked = answer !== undefined && !offer.answers[answer]?.taken ? answer : firstFree;
  const pick = offer.answers[picked];
  const price = pick ? BigInt(pick.price) : 0n;
  const short = balance !== undefined && balance < price ? price - balance : undefined;
  const pay = limits
    ? payOptions({
        balance,
        price,
        cards: yoursRead.yours?.held ?? [],
        limits,
        picked: payPick,
        now: BigInt(now),
      })
    : undefined;
  const chosenCard = pay?.chosen.kind === "card" ? pay.chosen.card : undefined;
  const borrowWith = pay?.cards.find((c) => c.reveal.card.address === chosenCard);
  // the seat the Loan pays for: the free answer of the split that is filling, or the answer of a new split
  const seat =
    offer.kind === "join"
      ? { split: offer.split.address, answer: picked }
      : { machine: pack.code, question: question.id, answer: picked };

  async function take() {
    if (!wallet || !pick) return;
    setBusy(true);
    setError(undefined);
    try {
      let split = offer.kind === "join" ? offer.split.address : undefined;
      if (offer.kind === "join") await joinSplitWithWallet(wallet, offer.split, picked);
      else
        split = await openSplitWithWallet(wallet, {
          machine: pack.code,
          question: question.id,
          answer: picked,
        });
      if (split) router.push(splitPath(split));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The split could not be joined.");
      setBusy(false);
    }
  }

  return (
    <div className="split-panel">
      <fieldset className="split-questions" aria-label="Question">
        {questions.map((q) => (
          <Button
            key={q.id}
            size="chip"
            aria-pressed={q.id === question.id}
            selected={q.id === question.id}
            className="split-question"
            disabled={busy}
            onClick={() => {
              setChosen(q.id);
              setAnswer(undefined);
            }}
          >
            <SplitIcon name={q.id} size={22} />
            {/* "Gen 1", "PSA 10": a number never starts a line of its own */}
            <span className="split-question-words">{q.title.replace(/ (?=\d)/g, "\u00a0")}</span>
          </Button>
        ))}
      </fieldset>
      {offer.kind === "join" ? (
        <p className="split-joining">
          <SplitIcon name="clock" size={18} />
          {offer.split.answers.filter((a) => a.holder).length} of {offer.answers.length} taken ·{" "}
          {formatWait(offer.fillsIn)} left
        </p>
      ) : null}
      <fieldset className="split-answers" aria-label="Answer">
        {offer.answers.map((a, i) => (
          <button
            key={a.label}
            type="button"
            aria-pressed={i === picked}
            className={`split-answer${i === picked ? " on" : ""}${a.taken ? " taken" : ""}`}
            disabled={a.taken || busy}
            onClick={() => setAnswer(i)}
          >
            {i === picked ? (
              <svg
                className="split-check"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M5 12.5l4.5 4.5L19 7.5"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <span className="split-check" aria-hidden="true" />
            )}
            <span className="split-answer-label">{a.label}</span>
            <span className="split-answer-price">{a.taken ? "Taken" : formatPrice(BigInt(a.price))}</span>
            <span className="split-answer-odds">{a.odds}%</span>
            <span className="split-answer-bar" aria-hidden="true">
              <span className="split-answer-fill" style={{ width: `${a.odds}%` }} />
            </span>
          </button>
        ))}
      </fieldset>
      {wallet ? (
        <PayWith
          pay={pay}
          balance={balance}
          failed={
            yoursRead.error ??
            (limitsFailed && !limits
              ? "Could not read the borrowing limits. Try again in a moment."
              : undefined)
          }
          onRetry={() => {
            void yoursRead.refresh();
            if (!limits) loadLimits();
          }}
          reading={!yoursRead.yours}
          disabled={busy}
          onPick={setPayPick}
        />
      ) : null}
      {borrowWith && pick ? <BorrowTerms reveal={borrowWith.reveal} limits={limits} price={price} /> : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!wallet ? (
        <Button variant="primary" className="split-take" onClick={openConnect}>
          Connect wallet
        </Button>
      ) : borrowWith && pick ? (
        <Button
          variant="primary"
          className="split-take"
          disabled={busy}
          onClick={() => {
            const card = borrowWith.reveal.card.address;
            // the Card's seat ticket reads the same terms and borrows at once: one press here
            pressOnArrival(card, seat, {
              price,
              imageUrl: borrowWith.reveal.card.imageUrl,
              name: borrowWith.reveal.card.name,
            });
            router.push(ticketPath(card, { tab: "seat", ...seat }));
          }}
        >
          Borrow & take {pick.label}
        </Button>
      ) : short !== undefined ? (
        <Button variant="primary" className="split-take" disabled>
          Need {formatUsdc(short)} more
        </Button>
      ) : (
        <Button
          variant="primary"
          className="split-take"
          disabled={!pick || busy}
          pending={busy}
          onClick={() => void take()}
        >
          {pick ? `Take ${pick.label} · ${formatPrice(price)}` : "Every answer is taken"}
        </Button>
      )}
      <p className="muted split-rule">
        <span className="split-rule-fact">
          <SplitIcon name="clock" />
          {FILL_MINUTES} min to fill
        </span>
        <span className="split-rule-fact">
          <SplitIcon name="refund" />
          or refunded
        </span>
      </p>
    </div>
  );
}

/**
 * Pay with (mockup P1): the wallet with its balance, then the Player's Cards that can borrow the seat's price, side by side in
 * a strip that scrolls sideways, each with the most it can borrow.
 */
function PayWith({
  pay,
  balance,
  failed,
  onRetry,
  reading,
  disabled,
  onPick,
}: {
  pay: PayOptions | undefined;
  balance: bigint | undefined;
  failed: string | undefined;
  onRetry: () => void;
  reading: boolean;
  disabled: boolean;
  onPick: (source: PaySource) => void;
}) {
  const chosen = pay?.chosen;
  const short = pay !== undefined && !pay.wallet.enough && balance !== undefined;
  return (
    <fieldset className="split-pay" aria-label="Pay with">
      <legend className="split-pay-label">Pay with</legend>
      <button
        type="button"
        className={`split-pay-source split-pay-wallet${chosen?.kind === "wallet" ? " on" : ""}`}
        aria-pressed={chosen?.kind === "wallet"}
        disabled={disabled || short}
        onClick={() => onPick({ kind: "wallet" })}
      >
        <span className="split-pay-name">Wallet</span>
        <span className="split-pay-amount">{balance !== undefined ? formatUsdc(balance) : "…"}</span>
        {short ? <span className="split-pay-note">Not enough</span> : null}
      </button>
      {failed ? (
        <div className="split-pay-status">
          <p className="error" role="alert">
            {failed}
          </p>
          <Button size="chip" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : reading || !pay ? (
        <p className="muted split-pay-status">Reading your Cards…</p>
      ) : pay.cards.length === 0 ? null : (
        <div className="split-pay-cards">
          {pay.cards.map(({ reveal, max }) => {
            const on = chosen?.kind === "card" && chosen.card === reveal.card.address;
            const title = tileName(reveal.card.name);
            return (
              <button
                key={reveal.card.address}
                type="button"
                className={`split-pay-source split-pay-card${on ? " on" : ""}`}
                aria-pressed={on}
                disabled={disabled}
                onClick={() => onPick({ kind: "card", card: reveal.card.address })}
              >
                {title.grade ? <span className="split-pay-grade">{title.grade}</span> : null}
                <span className="split-pay-thumb">
                  <CardImage card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name} />
                </span>
                <span className="split-pay-name">{title.name}</span>
                <span className="split-pay-amount">up to {formatUsdc(max)}</span>
              </button>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

/** The Loan for this seat on the chosen Card: the price borrowed, its fee and its Deadline. */
function BorrowTerms({
  reveal,
  limits,
  price,
}: {
  reveal: Reveal;
  limits: Limits | undefined;
  price: bigint;
}) {
  if (!limits) return null;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const terms = summarise({ principal: price, buyback: reveal.buyback, leverage: 1, now, windowEnd, limits });
  return (
    <p className="split-pay-terms">
      Borrow {formatPrice(price)} · fee {formatOwed(terms.fee)}
      {terms.deadline.ok ? ` · repay by ${formatDeadline(terms.deadline.deadline)}` : ""}
    </p>
  );
}
