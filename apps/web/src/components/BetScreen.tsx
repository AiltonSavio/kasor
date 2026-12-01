"use client";

import { address } from "@solana/kit";
import { useEffect, useMemo, useState } from "react";
import { titleSize } from "@/lib/cardName";
import { NETWORK } from "@/lib/config";
import { browserStore, soldRecord } from "@/lib/history";
import { loanKey } from "@/lib/loanRef";
import { fetchLoanForCard } from "@/lib/loans";
import { formatUsdc } from "@/lib/money";
import { loanStillOpen, type Position, remembered } from "@/lib/pm/position";
import { useSettlePending } from "@/lib/pm/useSettlePending";
import { positionState } from "@/lib/position";
import type { StoredBet } from "@/lib/predict/store";
import { claimLabel } from "@/lib/predict/words";
import { type BetRead, loadBet, nextPollDelayMs, readBetState, runClaim } from "@/lib/predictRun";
import { CARDS, cardPath } from "@/lib/routes";
import { singleFlight } from "@/lib/sale";
import { useCardNames } from "@/lib/useCardNames";
import { fetchCardInfo } from "@/lib/useYours";
import { BetPanel, isSimulated } from "./BetPanel";
import { Button } from "./Button";
import { CardStage } from "./CardStage";
import { CardZoom } from "./CardZoom";
import { GlowSlab } from "./GlowSlab";
import { PinnedBar } from "./PinnedBar";
import { PmPosition } from "./PmPosition";
import { SiteHeader } from "./SiteHeader";
import { CardScreenSkeleton } from "./Skeletons";
import { useWallet } from "./WalletContext";

/** Until the first read of a bet comes back, the screen says it is being read. */
const FIRST_READ: BetRead = {
  state: { kind: "placing" },
  canClaim: false,
  announcedContractsMicro: null,
  figures: { entryPriceUsd: null, markPriceUsd: null, valueUsd: null, pnlUsd: null, paysIfRightUsd: null },
};

/**
 * A bet on its own screen, `/bets/<card>/<loan number>`: where it stands, its figures and Claim, for as long as the bet lives.
 * The Card's own screen shows the bet only while its Loan is open; after the Loan is repaid or the Card is sold, this is where
 * the bet is followed to its result and claimed. It is found from what this browser remembers of the bet.
 */
export function BetScreen({ card, loanNumber }: { card: string; loanNumber: string }) {
  const { wallet } = useWallet();
  const ref = useMemo(() => ({ card, loanNumber: BigInt(loanNumber) }), [card, loanNumber]);
  // undefined: not looked for yet (storage is the browser's); null: this browser remembers no such bet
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

  // The Card the bet was placed with: what the bet kept of it, what a sale kept, or the chain.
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

  // Read now and again as often as the bet's state needs, until nothing more can change.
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

  // A bet still being checked is settled from the chain, and another tab's changes are followed (ticket 46).
  useSettlePending(ref, pm, setPm);
  useEffect(() => {
    const key = loanKey(`pm-${NETWORK}`, ref);
    const follow = (e: StorageEvent) => {
      if (e.key === key) setPm(remembered(ref));
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, [ref]);

  // While the bet's Loan is open its payout is the Card's, with the Repay (ticket 46): unknown until read, and closed only when read.
  const [pmLoanOpen, setPmLoanOpen] = useState<boolean>();
  useEffect(() => {
    if (!pm) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    // read again every ten seconds: the Loan can be repaid or sold in another tab, and a failed read is asked again
    const check = async () => {
      try {
        const loan = await fetchLoanForCard(address(card));
        if (live) setPmLoanOpen(loanStillOpen(loan, ref));
      } catch {
        // unknown: the payout stays off until a read says the Loan is closed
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

  if (pm)
    return (
      <div className="page">
        <SiteHeader />
        <main className="screen">
          {pm.pending ? (
            <p role="status">Checking your bet with Solana. Nothing can be done with it until we know.</p>
          ) : pmLoanOpen === true ? (
            <p>This Card's Loan is open: its winnings are taken together with the Repay, on the Card.</p>
          ) : pmLoanOpen === undefined ? (
            <p role="status">Reading this Card's Loan…</p>
          ) : null}
          {pm.pending ? null : <PmPosition loan={ref} position={pm} payoutHere={pmLoanOpen === false} />}
          <div className="actions">
            {pmLoanOpen === true ? (
              <Button variant="primary" href={cardPath(card)}>
                Open the Card
              </Button>
            ) : null}
            <Button variant="secondary" href={CARDS}>
              Your Cards
            </Button>
          </div>
        </main>
      </div>
    );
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
