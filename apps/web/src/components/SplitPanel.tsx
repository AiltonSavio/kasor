"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { usdcBalance } from "@/lib/chain";
import { formatUsdc } from "@/lib/money";
import {
  getFillingSplits,
  getSplitPrices,
  joinSplitWithWallet,
  openSplitWithWallet,
} from "@/lib/packSplit/client";
import { splitOffer } from "@/lib/packSplit/offer";
import type { QuestionPrices, SplitQuestionId, SplitSummary } from "@/lib/packSplit/types";
import { formatPrice, formatWait } from "@/lib/packSplit/view";
import type { Pack } from "@/lib/packs";
import { splitPath } from "@/lib/routes";
import { Button } from "./Button";
import { useWallet } from "./WalletContext";

/** How often the splits filling on this pack are read again while the tab is open. */
const FILLING_EVERY_MS = 10_000;

/**
 * The pack page's Split tab (ticket 77, mockup 1A): the questions, each answer's price and share of the pack's recent pulls,
 * and one button that takes the chosen answer, joining a split that is filling with it free, else opening a new one.
 */
export function SplitPanel({ pack }: { pack: Pack }) {
  const { wallet, openConnect } = useWallet();
  const router = useRouter();
  const [questions, setQuestions] = useState<QuestionPrices[]>();
  const [filling, setFilling] = useState<SplitSummary[]>([]);
  const [chosen, setChosen] = useState<SplitQuestionId>();
  const [answer, setAnswer] = useState<number>();
  const [balance, setBalance] = useState<bigint>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    let live = true;
    getSplitPrices(pack.code).then(
      (q) => live && setQuestions(q),
      () => live && setQuestions([]),
    );
    const read = () =>
      getFillingSplits(pack.code).then(
        (s) => {
          if (!live) return;
          setFilling(s);
          setNow(Math.floor(Date.now() / 1000));
        },
        () => undefined,
      );
    void read();
    const timer = setInterval(read, FILLING_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [pack.code]);

  useEffect(() => {
    setBalance(undefined);
    if (!wallet) return;
    void usdcBalance(wallet.address).then(setBalance, () => undefined);
  }, [wallet]);

  if (questions === undefined) {
    return <div className="split-panel split-loading" aria-busy="true" />;
  }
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
            {q.title}
          </Button>
        ))}
      </fieldset>
      {offer.kind === "join" ? (
        <p className="split-joining">
          {offer.split.answers.filter((a) => a.holder).length} of {offer.answers.length} taken · Fills in{" "}
          {formatWait(offer.fillsIn)}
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
          </button>
        ))}
      </fieldset>
      <div className="split-pay">
        <span className="split-pay-label">Pay from</span>
        <span className="split-pay-wallet">
          Wallet
          {balance !== undefined ? <span className="split-pay-amount">{formatUsdc(balance)}</span> : null}
        </span>
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!wallet ? (
        <Button variant="primary" className="split-take" onClick={openConnect}>
          Connect wallet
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
      <p className="muted split-rule">Bought when every answer is taken. Refunded if not in 30 min.</p>
    </div>
  );
}
