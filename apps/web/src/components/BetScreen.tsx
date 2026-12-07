"use client";

import { address } from "@solana/kit";
import { useEffect, useMemo, useState } from "react";
import { titleSize } from "@/lib/cardName";
import { NETWORK } from "@/lib/config";
import { browserStore, soldRecord } from "@/lib/history";
import type { LoanRef } from "@/lib/loanRef";
import { loanKey } from "@/lib/loanRef";
import { fetchLoanForCard } from "@/lib/loans";
import { formatUsdc } from "@/lib/money";
import { loanStillOpen, type Position, remembered } from "@/lib/pm/position";
import { useSettlePending } from "@/lib/pm/useSettlePending";
import { positionState } from "@/lib/position";
import { type BetRead, nextPollDelayMs, readBetState } from "@/lib/predict/betRead";
import type { StoredBet } from "@/lib/predict/store";
import { claimLabel } from "@/lib/predict/words";
import { loadBet, runClaim } from "@/lib/predictRun";
import { CARDS, cardPath } from "@/lib/routes";
import { singleFlight } from "@/lib/sale";
import { useCardNames } from "@/lib/useCardNames";
import { fetchCardInfo } from "@/lib/useYours";
import { BetPanel, isSimulated } from "./BetPanel";
import { Button } from "./Button";
import { CardStage } from "./CardStage";
import { CardZoom } from "./CardZoom";
import { GlowSlab } from "./GlowSlab";
import { IntentLink } from "./IntentLink";
import { PinnedBar } from "./PinnedBar";
import { PmPosition } from "./PmPosition";
import { SiteHeader } from "./SiteHeader";
import { CardScreenSkeleton } from "./Skeletons";
import type { GivenRead } from "./usePmPosition";
import { useWallet } from "./WalletContext";

const FIRST_READ: BetRead = {
  state: { kind: "placing" },
  canClaim: false,
  announcedContractsMicro: null,
  figures: { entryPriceUsd: null, markPriceUsd: null, valueUsd: null, pnlUsd: null, paysIfRightUsd: null },
};

export function BetScreen({ card, loanNumber }: { card: string; loanNumber: string }) {
  const { wallet } = useWallet();
  const ref = useMemo(() => ({ card, loanNumber: BigInt(loanNumber) }), [card, loanNumber]);
  const [pm, setPm] = useState<Position | null>(null);
  const [bet, setBet] = useState<StoredBet | null>();
  const [read, setRead] = useState<BetRead>();
  const [seen, setSeen] = useState<{ name: string; imageUrl?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));

  useEffect(() => {
    setPm(remembered(ref));
    setBet(loadBet(ref) ?? null);
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 1000);
    return () => clearInterval(id);
  }, [ref]);

  const viewer = wallet?.address;
  useEffect(() => {
    if (!bet || bet.kind === "failed") return;
    if (bet.cardName) return setSeen({ name: bet.cardName, imageUrl: bet.cardImage });
    const sale = viewer ? soldRecord(browserStore(), viewer, card) : undefined;
    if (sale) return setSeen({ name: sale.name, imageUrl: sale.imageUrl });
    let cancelled = false;
    fetchCardInfo(address(card)).then(
      (info) => !cancelled && setSeen({ name: info.name, imageUrl: info.imageUrl }),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [bet, card, viewer]);

  const found = bet !== undefined && bet !== null;
  useEffect(() => {
    if (!found) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const stored = loadBet(ref);
      if (!stored) return;
      const next = await readBetState(stored);
      if (cancelled) return;
      setRead(next);
      const wait = nextPollDelayMs(next.state);
      if (wait !== null) timer = setTimeout(tick, wait);
    };
    void tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [found, ref]);

  const once = useMemo(() => singleFlight((run: () => Promise<void>) => run()), []);
  const claim = () =>
    once(async () => {
      const stored = loadBet(ref);
      if (!wallet || !stored || !read) return;
      setBusy(true);
      setError(undefined);
      const out = await runClaim({ wallet, stored, state: read.state, onProgress: () => undefined });
      if (!out.ok) setError(out.message);
      const after = loadBet(ref);
      if (after) {
        setBet(after);
        setRead(await readBetState(after));
      }
      setBusy(false);
    });

  const nameOf = useCardNames(seen ? [{ card, name: seen.name }] : []);

  useSettlePending(ref, pm, setPm);
  useEffect(() => {
    const key = loanKey(`pm-${NETWORK}`, ref);
    const follow = (e: StorageEvent) => {
      if (e.key === key) setPm(remembered(ref));
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, [ref]);

  const [pmLoanOpen, setPmLoanOpen] = useState<boolean>();
  useEffect(() => {
    if (!pm) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const loan = await fetchLoanForCard(address(card));
        if (live) setPmLoanOpen(loanStillOpen(loan, ref));
      } catch {
      } finally {
        if (live) timer = setTimeout(check, 10_000);
      }
    };
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pm, card, ref]);

  if (pm) return <BetPositionView pm={pm} loanRef={ref} card={card} loanOpen={pmLoanOpen} />;
  if (bet === undefined) {
    return (
      <div className="page">
        <SiteHeader />
        <CardScreenSkeleton label="Opening your bet" />
      </div>
    );
  }
  if (bet === null || bet.kind === "failed") {
    return (
      <div className="page">
        <SiteHeader />
        <main className="screen">
          <h1 className="title">No bet to show</h1>
          <p className="subtitle">
            This browser does not remember a bet placed with this Card. A bet is kept in the browser it was
            placed from.
          </p>
          <div className="actions">
            <Button variant="primary" href={CARDS}>
              Your Cards
            </Button>
          </div>
        </main>
      </div>
    );
  }

  const shown = read ?? FIRST_READ;
  const name = seen ? nameOf(card, seen.name) : "Your Card";
  const glow = shown.figures.pnlUsd === null ? undefined : positionState(shown.figures.pnlUsd);
  const mine = wallet !== undefined && bet.owner === wallet.address;
  return (
    <div className="page">
      <SiteHeader />
      <div className="card-page">
        <div className="card-page-grid">
          <CardStage>
            <CardZoom card={card} url={seen?.imageUrl} name={name}>
              <GlowSlab card={card} url={seen?.imageUrl} name={name} state={glow} />
            </CardZoom>
          </CardStage>
          <div className="card-page-body perp-body">
            <h1 className={`card-title perp-name title-${titleSize(name)}`} title={name}>
              Bet placed with {name}
            </h1>
            <BetPanel bet={bet} read={shown} now={now} loanOpen={false} />
            {!mine ? <p className="muted">Connect the wallet that placed this bet to claim it.</p> : null}
            <PinnedBar className="action-bar">
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
              {shown.canClaim ? (
                <Button variant="primary" disabled={!mine || busy} onClick={claim} pending={busy}>
                  {busy
                    ? "Claiming"
                    : claimLabel(formatUsdc(shown.figures.paysIfRightUsd ?? 0n), isSimulated(bet))}
                </Button>
              ) : null}
              <Button href={cardPath(card)}>See the Card</Button>
            </PinnedBar>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The page of a prediction-market bet bought with a Loan: the bet as its market's card, and what to do next. */
export function BetPositionView({
  pm,
  loanRef,
  card,
  loanOpen,
  given,
}: {
  pm: Position;
  loanRef: LoanRef;
  card: string;
  loanOpen: boolean | undefined;
  given?: GivenRead;
}) {
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen bet-position">
        <div className="bet-position-head">
          <IntentLink href={CARDS} className="back-arrow" aria-label="Back to Your Cards">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </IntentLink>
          <h1 className="terms-title">Your bet</h1>
        </div>
        {pm.pending ? (
          <p className="muted" role="status">
            Checking your bet with Solana.
          </p>
        ) : (
          <PmPosition loan={loanRef} position={pm} given={given} payoutHere={loanOpen === false} />
        )}
        {loanOpen === true ? (
          <>
            <p className="muted bet-position-note">Winnings are collected when you repay the Loan.</p>
            <Button variant="primary" href={cardPath(card)}>
              Open the Card
            </Button>
          </>
        ) : loanOpen === undefined && !pm.pending ? (
          <p className="muted bet-position-note" role="status">
            Reading the Loan…
          </p>
        ) : null}
      </main>
    </div>
  );
}
