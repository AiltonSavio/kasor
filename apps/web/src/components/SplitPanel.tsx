"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { pressOnArrival } from "@/lib/arrivalPress";
import type { Limits } from "@/lib/borrow";
import { mayHaveLanded } from "@/lib/chain";
import { NETWORK } from "@/lib/config";
import { useYours } from "@/lib/data/cards";
import { loanLimitsRead } from "@/lib/data/limits";
import { useUsdcBalance } from "@/lib/data/wallet";
import type { Reveal } from "@/lib/flow";
import { formatShortfall } from "@/lib/money";
import { joinSplitWithWallet, type NewSplitInput, openSplitWithWallet } from "@/lib/packSplit/client";
import { splitOffer } from "@/lib/packSplit/offer";
import { type PaySource, payOptions } from "@/lib/packSplit/pay";
import type { QuestionPrices, SplitQuestionId, SplitSummary } from "@/lib/packSplit/types";
import { answerParts, FILL_MINUTES, formatPrice, formatWait } from "@/lib/packSplit/view";
import type { Pack } from "@/lib/packs";
import { splitPath } from "@/lib/routes";
import { ticketPath } from "@/lib/ticketAddress";
import type { AppWallet } from "@/lib/wallet/types";
import { AnswerLabel } from "./AnswerLabel";
import { Button } from "./Button";
import { BorrowTerms, PayWith } from "./PayWith";
import { SplitIcon } from "./SplitIcon";
import { useTokenPay } from "./TokenPaySheet";
import { useWallet } from "./WalletContext";

/** A fixture's balance, limits and Cards (none stands for the moment they are still being read), and the Player's pick. */
export type SplitPayFixture = { balance: bigint; limits: Limits; held?: Reveal[]; picked?: PaySource };

export function SplitPanel({
  pack,
  questions,
  filling,
  now,
  payFixture,
  context,
}: {
  pack: Pack;
  questions: QuestionPrices[];
  filling: SplitSummary[];
  now: number;
  /** A fixture screen's wallet balance, limits and Cards, in place of reading them. */
  payFixture?: SplitPayFixture;
  context?: import("@/lib/tokenPack/community").SplitContext | undefined;
}) {
  const client = useQueryClient();
  const { wallet, openConnect } = useWallet();
  const router = useRouter();
  const [chosen, setChosen] = useState<SplitQuestionId>();
  const [answer, setAnswer] = useState<number>();
  const [submitted, setSubmitted] = useState<{
    question: QuestionPrices;
    offer: ReturnType<typeof splitOffer>;
    picked: number;
  }>();
  const busy = submitted !== undefined;
  const [payPick, setPayPick] = useState<PaySource | undefined>(payFixture?.picked);
  const liveYours = useYours(context || payFixture ? undefined : wallet?.address);
  const yoursRead = payFixture
    ? { ...liveYours, yours: payFixture.held ? { held: payFixture.held } : undefined }
    : liveYours;
  const limitsRead = useQuery({
    ...loanLimitsRead(),
    enabled: !context && !payFixture && wallet !== undefined,
  });
  const limits: Limits | undefined = payFixture?.limits ?? limitsRead.data?.limits;
  const limitsFailed = limitsRead.isError;
  const loadLimits = () => void limitsRead.refetch();
  const [error, setError] = useState<string>();

  const liveBalance = useUsdcBalance(wallet?.address, !payFixture).balance;
  const balance = payFixture ? payFixture.balance : liveBalance;

  const question = submitted?.question ?? questions.find((q) => q.id === chosen) ?? questions[0];
  if (!question) {
    return (
      <div className="split-panel">
        <p className="muted">This pack can't be split right now.</p>
      </div>
    );
  }
  const offer =
    submitted?.offer ??
    splitOffer({
      walletOnly: context ? balance : undefined,
      prices: question,
      open: filling,
      me: wallet?.address,
      now,
    });
  const affordable = offer.answers.findIndex(
    (a) => !a.taken && context && balance !== undefined && BigInt(a.price) <= balance,
  );
  const firstFree = affordable >= 0 ? affordable : offer.answers.findIndex((a) => !a.taken);
  const picked =
    submitted?.picked ??
    (answer !== undefined && offer.answers[answer] && !offer.answers[answer].taken ? answer : firstFree);
  const pick = offer.answers[picked];
  const price = pick ? BigInt(pick.price) : 0n;
  const short = balance !== undefined && balance < price ? price - balance : undefined;
  const pay =
    !context && limits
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
    setSubmitted({ question, offer, picked });
    setError(undefined);
    try {
      let split = offer.kind === "join" ? offer.split.address : undefined;
      if (offer.kind === "join")
        await joinSplitWithWallet(
          wallet,
          offer.split,
          picked,
          context ? { client, storefront: context } : undefined,
        );
      else
        split = await openSplitWithWallet(wallet, {
          ...(context && { context, price: pick.price }),
          machine: pack.code,
          question: question.id,
          answer: picked,
          label: question.answers[picked]?.label,
        });
      if (split) router.push(splitPath(split));
    } catch (e) {
      setError(e instanceof Error ? e.message : "The split could not be joined.");
      setSubmitted(undefined);
    }
  }

  return (
    <div className="split-panel">
      <label className="split-question">
        <SplitIcon name={question.id} size={22} />
        <select
          aria-label="Question"
          value={question.id}
          disabled={busy}
          onChange={(event) => {
            setChosen(event.target.value as SplitQuestionId);
            setAnswer(undefined);
          }}
        >
          {questions.map((q) => (
            <option key={q.id} value={q.id}>
              {q.title}
            </option>
          ))}
        </select>
      </label>
      <p className={offer.kind === "join" ? "split-joining" : "split-count"}>
        {offer.answers.filter((a) => a.taken).length} of {offer.answers.length} seats taken
        {offer.kind === "join" ? ` · ${formatWait(offer.fillsIn)} left` : null}
      </p>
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
              <span className="split-check">
                <SplitIcon name="check" size={18} />
                <span className="visually-hidden">Selected</span>
              </span>
            ) : null}
            <AnswerLabel className="split-answer-label" label={a.label} />
            <span className="split-answer-price">
              {a.taken ? "Taken · " : null}
              {formatPrice(BigInt(a.price))}
            </span>
            <span className="split-answer-odds">{a.odds}% chance</span>
          </button>
        ))}
      </fieldset>
      {wallet && !context ? (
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
          shortWalletPays
          onPick={setPayPick}
        />
      ) : null}
      {borrowWith && pick ? <BorrowTerms reveal={borrowWith.reveal} limits={limits} price={price} /> : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!context && wallet && pick && !borrowWith ? (
        <PayWithToken
          wallet={wallet}
          offer={offer}
          answer={picked}
          price={price}
          open={{
            machine: pack.code,
            question: question.id,
            answer: picked,
            label: question.answers[picked]?.label,
          }}
          disabled={busy}
          onOpened={(split) => router.push(splitPath(split))}
          onTaken={(split) => router.push(splitPath(split))}
        />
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
          disabled={!pick || busy || (!!context && balance === undefined)}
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

/**
 * T4: a text link above the confirm button that pays the seat's own USDC price with a token the Player holds. A member's seat
 * is one approval (the swap, then `join_split`); the opener's is two (the swap, then the server's co-signed `open_split`).
 * Devnet has no swap market: it shows the tokens, their live price and verdicts, and marks the payment mainnet only.
 */
const SWAP_USDC_KEPT = "Your USDC from the swap is in your wallet.";
const OPEN_UNCONFIRMED =
  "We could not confirm the split was opened. Check Pack Split and your USDC before paying again.";

function PayWithToken({
  wallet,
  offer,
  answer,
  price,
  open,
  disabled,
  onOpened,
  onTaken,
}: {
  wallet: AppWallet;
  offer: ReturnType<typeof splitOffer>;
  answer: number;
  price: bigint;
  open: NewSplitInput;
  disabled: boolean;
  onOpened: (split: string) => void;
  onTaken: (split: string) => void;
}) {
  const [failed, setFailed] = useState<string>();
  const payable = NETWORK === "mainnet";
  const tokenPay = useTokenPay(
    offer.kind === "join"
      ? {
          purpose: "seat",
          wallet,
          payable,
          split: offer.split,
          answer,
          onTaken: () => onTaken(offer.split.address),
        }
      : {
          purpose: "seat-open",
          wallet,
          payable,
          open: async () => {
            try {
              onOpened(await openSplitWithWallet(wallet, open));
              return true;
            } catch (e) {
              setFailed(
                mayHaveLanded(e)
                  ? OPEN_UNCONFIRMED
                  : `${e instanceof Error ? e.message : "The split could not be opened."} ${SWAP_USDC_KEPT}`,
              );
              return false;
            }
          },
        },
  );
  return (
    <>
      <Button
        variant="quiet"
        size="text"
        className="split-token-link"
        disabled={disabled}
        onClick={() => {
          setFailed(undefined);
          tokenPay.show(price);
        }}
      >
        Pay with another token ›
      </Button>
      {failed || tokenPay.swappedOnly ? (
        <p className="error" role="alert">
          {failed ?? `The swap went through, but the split was not opened. ${SWAP_USDC_KEPT}`}
        </p>
      ) : null}
      {tokenPay.sheet}
    </>
  );
}
