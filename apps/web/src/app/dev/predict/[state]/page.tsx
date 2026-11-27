// DEV ONLY: the live Card for a bet in each of its states, with fixed data and no chain, for design checks and the layout check.
"use client";

const DEV_SIGNATURE =
  "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";

import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { PredictionLoan } from "@/components/PredictionLoan";
import type { OpenLoan } from "@/lib/loans";
import type { BetFiguresRead } from "@/lib/predict/figures";
import type { BetState } from "@/lib/predict/state";
import type { StoredBet } from "@/lib/predict/store";
import type { BetRead } from "@/lib/predictRun";

const PLAYER = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const CARD = "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy";
const NAME = "2024 #018 Cinder Fox PSA 10";
const IMAGE = "/slab-glimmer-otter.webp";
const HOUR = 3_600n;

type Scenario = { state: BetState; figures: Partial<BetFiguresRead>; canClaim?: boolean; failed?: string };
const FIGS = {
  entryPriceUsd: 620_000n,
  markPriceUsd: 690_000n,
  valueUsd: 44_520_000n,
  paysIfRightUsd: 64_520_000n,
};
const SCENARIOS: Record<string, Scenario> = {
  placing: { state: { kind: "placing" }, figures: {} },
  unfilled: { state: { kind: "unfilled" }, figures: { paysIfRightUsd: 64_520_000n } },
  open: { state: { kind: "open", contractsMicro: 64_520_000n }, figures: { ...FIGS, pnlUsd: 4_600_000n } },
  loss: {
    state: { kind: "open", contractsMicro: 64_520_000n },
    figures: { ...FIGS, markPriceUsd: 420_000n, valueUsd: 27_100_000n, pnlUsd: -12_900_000n },
  },
  waiting: {
    state: { kind: "awaiting-result", contractsMicro: 64_520_000n },
    figures: { ...FIGS, pnlUsd: 4_600_000n },
  },
  won: {
    state: { kind: "won", payoutMicro: 64_520_000n, claim: "claim-needed" },
    figures: { ...FIGS, pnlUsd: 24_120_000n },
    canClaim: true,
  },
  paid: {
    state: { kind: "won", payoutMicro: 64_520_000n, claim: "claimed" },
    figures: { ...FIGS, pnlUsd: 24_120_000n },
  },
  lost: { state: { kind: "lost" }, figures: { ...FIGS, pnlUsd: -40_400_000n } },
  cancelled: { state: { kind: "cancelled" }, figures: { ...FIGS, pnlUsd: 0n } },
  failed: {
    state: { kind: "failed" },
    figures: {},
    failed: "We could not place the bet. Try again in a moment.",
  },
};

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const { state } = use(params);
  if (process.env.NODE_ENV === "production") notFound();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const scenario = SCENARIOS[state];
  if (!mounted) return null;
  if (!scenario) notFound();
  const NOW = BigInt(Math.floor(Date.now() / 1000));
  const loan: OpenLoan = {
    address: CARD as never,
    state: "drawn",
    standard: "core",
    card: CARD as never,
    player: PLAYER as never,
    loanNumber: 12n,
    principal: 40_000_000n,
    fee: 400_000n,
    floor: 51_000_000n,
    windowEnd: NOW + 3n * 24n * HOUR,
    deadline: NOW + 2n * 24n * HOUR + 4n * HOUR,
    depositedAt: NOW - 3n * HOUR,
    drawnAt: NOW - 2n * HOUR,
    recoveryAt: NOW + 3n * 24n * HOUR - HOUR,
  };
  // `?sim` shows the sandbox's simulated bet (the Seeker run's Down) in the same state.
  const simulated = new URLSearchParams(window.location.search).has("sim");
  const bet: StoredBet = scenario.failed
    ? { kind: "failed", card: CARD, loanNumber: loan.loanNumber, owner: PLAYER, message: scenario.failed }
    : simulated
      ? {
          kind: "stand-in",
          card: CARD,
          loanNumber: loan.loanNumber,
          owner: PLAYER,
          title: "Bitcoin Up or Down - November 26, 7:40PM-7:45PM ET",
          label: "Down",
          amount: 40_000_000n,
          bet: {
            simulated: true,
            marketId: "m",
            isYes: true,
            placedAt: NOW - 2n * HOUR,
            fillsAt: NOW - 2n * HOUR,
            closeTime: NOW + 5n * HOUR,
            priceUsd: 620_000n,
            contractsMicro: 64_520_000n,
            costMicro: 40_000_000n,
            feeMicro: 400_000n,
            claimedAt: null,
          },
          resolvedAt: null,
          result: null,
        }
      : {
          kind: "order",
          card: CARD,
          loanNumber: loan.loanNumber,
          owner: PLAYER,
          marketId: "m",
          title: "BTC above $100k on Friday?",
          label: "Yes",
          isYes: true,
          amount: 40_000_000n,
          closeTime: NOW + 5n * HOUR,
          placedAt: NOW - 2n * HOUR,
          orderPubkey: "o",
          positionPubkey: "p",
          contractsMicro: 64_520_000n,
          feeUsd: 400_000n,
          signature: "s",
        };
  const read: BetRead = {
    state: scenario.state,
    canClaim: scenario.canClaim === true,
    announcedContractsMicro: 64_520_000n,
    figures: {
      entryPriceUsd: null,
      markPriceUsd: null,
      valueUsd: null,
      pnlUsd: null,
      paysIfRightUsd: null,
      ...scenario.figures,
    },
  };
  return (
    <PredictionLoan
      receipt={{ signature: DEV_SIGNATURE, network: "devnet" }}
      name={NAME}
      imageUrl={IMAGE}
      loan={loan}
      bet={bet}
      read={read}
      now={NOW}
      isPlayer
      onClaim={() => {}}
      onReclaim={() => {}}
      onGiveUp={() => {}}
    />
  );
}
