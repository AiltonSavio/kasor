"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { pressOnArrival } from "@/lib/arrivalPress";
import type { Limits } from "@/lib/borrow";
import { readLimits, usdcBalance } from "@/lib/chain";
import type { Reveal } from "@/lib/flow";
import { formatShortfall } from "@/lib/money";
import { joinSplitWithWallet, openSplitWithWallet } from "@/lib/packSplit/client";
import { splitOffer } from "@/lib/packSplit/offer";
import { type PaySource, payOptions } from "@/lib/packSplit/pay";
import type { QuestionPrices, SplitQuestionId, SplitSummary } from "@/lib/packSplit/types";
import { answerParts, FILL_MINUTES, formatPrice, formatWait } from "@/lib/packSplit/view";
import type { Pack } from "@/lib/packs";
import { splitPath } from "@/lib/routes";
import { ticketPath } from "@/lib/ticketAddress";
import { useYours } from "@/lib/useYours";
import { AnswerLabel } from "./AnswerLabel";
import { Button } from "./Button";
import { BorrowTerms, PayWith } from "./PayWith";
import { SplitIcon } from "./SplitIcon";
import { useWallet } from "./WalletContext";

/** A fixture's balance, limits and Cards; no Cards stands for the moment they are still being read. */
export type SplitPayFixture = { balance: bigint; limits: Limits; held?: Reveal[] };

export function SplitPanel({
  pack,
  questions,
  filling,
  now,
  payFixture,
}: {
  pack: Pack;
  questions: QuestionPrices[];
  filling: SplitSummary[];
  now: number;
  /** A fixture screen's wallet balance, limits and Cards, in place of reading them. */
  payFixture?: SplitPayFixture;
}) {
  const { wallet, openConnect } = useWallet();
  const router = useRouter();
  const [chosen, setChosen] = useState<SplitQuestionId>();
  const [answer, setAnswer] = useState<number>();
  const [balance, setBalance] = useState<bigint>();
  const [busy, setBusy] = useState(false);
  const [payPick, setPayPick] = useState<PaySource>();
  const liveYours = useYours(payFixture ? undefined : wallet?.address);
  const yoursRead = payFixture
    ? { ...liveYours, yours: payFixture.held ? { held: payFixture.held } : undefined }
    : liveYours;
  const [limits, setLimits] = useState<Limits | undefined>(payFixture?.limits);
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
    setBalance(payFixture?.balance);
    if (!wallet || payFixture) return;
    void usdcBalance(wallet.address).then(setBalance, () => undefined);
  }, [wallet, payFixture]);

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
  const seat =
    offer.kind === "join"
      ? { split: offer.split.address, answer: picked }
      : { machine: pack.code, question: question.id, answer: picked, label: question.answers[picked]?.label };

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
          label: question.answers[picked]?.label,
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
            <AnswerLabel className="split-answer-label" label={a.label} />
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
            pressOnArrival(
              card,
              { tab: "seat", ...seat },
              {
                price,
                imageUrl: borrowWith.reveal.card.imageUrl,
                name: borrowWith.reveal.card.name,
              },
            );
            router.push(ticketPath(card, { tab: "seat", ...seat }));
          }}
        >
          Borrow & take {answerParts(pick.label).name}
        </Button>
      ) : short !== undefined ? (
        <Button variant="primary" className="split-take" disabled>
          Need {formatShortfall(short)} more
        </Button>
      ) : (
        <Button
          variant="primary"
          className="split-take"
          disabled={!pick || busy}
          pending={busy}
          onClick={() => void take()}
        >
          {pick ? `Take ${answerParts(pick.label).name} · ${formatPrice(price)}` : "Every answer is taken"}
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
