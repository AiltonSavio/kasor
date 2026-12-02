"use client";

import { useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { loadCardInfo } from "@/lib/cardData";
import { hexToRgb } from "@/lib/carousel";
import { getSplit, joinSplitWithWallet } from "@/lib/packSplit/client";
import type { SplitSummary } from "@/lib/packSplit/types";
import { formatPrice, formatWait, type Seat, type SplitStage, splitScreen } from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { cardPath, splitPackPath } from "@/lib/routes";
import type { CardInfo } from "@/lib/useYours";
import { Button } from "./Button";
import { GlowSlab } from "./GlowSlab";
import { PackArt } from "./PackArt";
import { SeatOrbit } from "./SeatOrbit";
import { SiteHeader } from "./SiteHeader";
import { SplitPageSkeleton } from "./Skeletons";
import { SplitRip, splitRipSeen } from "./SplitRip";
import { VaultStage } from "./VaultStage";
import { useWallet } from "./WalletContext";

/** How often the split is read again until its end. */
const READ_EVERY_MS = 4_000;
const ENDED: readonly SplitStage[] = ["won", "lost", "decided", "refunded", "reimbursed"];
const STEPS: { stage: SplitStage; label: string }[] = [
  { stage: "buying", label: "Buying the pack" },
  { stage: "opening", label: "Opening" },
  { stage: "won", label: "The Card goes to the true answer" },
];
const MONEY_BACK: Partial<Record<SplitStage, string>> = {
  refunding: "This split did not go ahead. Everyone's money is on its way back.",
  refunded: "This split did not go ahead. Everyone's money is back.",
  reimbursing: "No Card came out. Everyone is being paid back.",
  reimbursed: "No Card came out. Everyone was paid back.",
};

/**
 * A Pack Split's own screen (ticket 77): the seats around the pack while it fills and runs (mockup 2A), then the Card and
 * whose it is (mockup 3A). A shared link opens it, and a visitor with a wallet can take a free seat here.
 */
export function SplitPage({ split: address }: { split: string }) {
  const { wallet, openConnect } = useWallet();
  const [split, setSplit] = useState<SplitSummary | null>();
  const [pack, setPack] = useState<Pack>();
  const [card, setCard] = useState<CardInfo>();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [busy, setBusy] = useState<number>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const screen = split ? splitScreen(split, wallet?.address, now) : undefined;
  const ended = screen ? ENDED.includes(screen.stage) : false;

  useEffect(() => {
    let live = true;
    const read = () =>
      getSplit(address).then(
        (s) => {
          if (!live) return;
          setSplit(s ?? null);
          setNow(Math.floor(Date.now() / 1000));
        },
        () => undefined,
      );
    void read();
    if (ended) return;
    const timer = setInterval(read, READ_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [address, ended]);

  const machine = split?.machine;
  useEffect(() => {
    if (!machine) return;
    void fetch("/api/packs")
      .then((r) => r.json() as Promise<{ packs?: Pack[] }>)
      .then(
        (r) => setPack(r.packs?.find((p) => p.code === machine)),
        () => undefined,
      );
  }, [machine]);

  const decided = screen?.card;
  useEffect(() => {
    if (!decided) return;
    void loadCardInfo(decided).then(setCard, () => undefined);
  }, [decided]);

  // a holder sees the Card come out of the pack once, as a rip shows it; the result's words follow it onto the stage
  const [rip, setRip] = useState<"on" | "handed" | "done">();
  const holderResult = decided !== undefined && (screen?.stage === "won" || screen?.stage === "lost");
  useEffect(() => {
    if (holderResult && rip === undefined) setRip(splitRipSeen(address) ? "done" : "on");
  }, [holderResult, rip, address]);

  if (split === undefined) {
    return (
      <Shell busy kind="running">
        <SplitPageSkeleton />
      </Shell>
    );
  }
  if (split === null || !screen) {
    return (
      <Shell>
        <p className="muted">This split could not be found.</p>
      </Shell>
    );
  }

  async function take(answer: number) {
    if (!wallet || !split) return;
    setBusy(answer);
    setError(undefined);
    try {
      await joinSplitWithWallet(wallet, split, answer);
      const fresh = await getSplit(address);
      if (fresh) setSplit(fresh);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The seat could not be taken.");
    }
    setBusy(undefined);
  }

  async function invite() {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: screen?.title, url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      }
    } catch {
      // the share sheet was closed
    }
  }

  if (screen.card !== undefined && screen.winner !== undefined) {
    const truth = screen.seats[screen.winner];
    const verdict =
      screen.stage === "won"
        ? "Yours"
        : screen.stage === "lost"
          ? "Not this time"
          : `${truth?.holder ?? "Its holder"}'s`;
    return (
      <Shell kind="result">
        {rip === "on" && pack && screen.card ? (
          <SplitRip
            split={address}
            pack={pack}
            card={screen.card}
            info={card}
            onHandOver={() => {
              // the result starts at its top, as the Card lands on its slab, whatever the page scrolled to before
              window.scrollTo({ top: 0 });
              setRip("handed");
            }}
            onDone={() => setRip("done")}
          />
        ) : null}
        <VaultStage className="split-reveal" glow={hexToRgb(accentFor(pack?.price ?? 25))}>
          <div className="split-reveal-card">
            <GlowSlab card={screen.card} url={card?.imageUrl} name={card?.name ?? "The Card"} ring />
          </div>
        </VaultStage>
        <div className={`split-result${rip === "on" ? " waiting" : rip === "handed" ? " arriving" : ""}`}>
          <p className="split-truth">
            <span>{truth?.label}</span>
            <span className="split-truth-mark">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.8" />
                <path d="M7.5 12.5l3 3 6-6.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              True
            </span>
          </p>
          <h1 className="split-verdict">{verdict}</h1>
          {/* a Card's name on chain is cut at 32 characters; the slab shows the whole one, so a cut name is left out */}
          {card && card.name.length < 32 ? <p className="split-card-name">{card.name}</p> : null}
          <div className="split-actions">
            {screen.stage === "won" ? (
              <>
                <Button variant="primary" href={`${cardPath(screen.card)}/trade`}>
                  Borrow against it
                </Button>
                <Button href={cardPath(screen.card)}>See your Card</Button>
              </>
            ) : machine ? (
              <Button variant="primary" href={splitPackPath(machine)}>
                Split another pack
              </Button>
            ) : null}
          </div>
        </div>
      </Shell>
    );
  }

  const seat = (s: Seat, i: number) => (
    <SeatTile
      key={s.label}
      seat={s}
      mine={i === screen.mine}
      action={
        s.holder || screen.stage !== "filling"
          ? undefined
          : screen.mine !== undefined
            ? { label: "Invite", onClick: () => void invite() }
            : wallet
              ? {
                  label: busy === i ? "Taking…" : "Take",
                  onClick: () => void take(i),
                  disabled: busy !== undefined,
                }
              : { label: "Take", onClick: openConnect }
      }
    />
  );
  const status =
    screen.stage === "filling" && screen.fillsIn !== undefined
      ? `${screen.taken} of ${screen.of} taken  |  Fills in ${formatWait(screen.fillsIn)}`
      : `${screen.taken} of ${screen.of} taken`;
  const stepAt = STEPS.findIndex((s) => s.stage === screen.stage);
  const steps = (className: string) => (
    <ol className={className}>
      {STEPS.map((s, i) => (
        <li
          key={s.stage}
          className={i === stepAt ? "split-step now" : i < stepAt ? "split-step done" : "split-step"}
        >
          {s.label}
        </li>
      ))}
    </ol>
  );
  // full: the pack is being bought and opened, and on a phone the steps stand over it while the seats and the pack blur
  const full = screen.stage === "buying" || screen.stage === "opening";
  return (
    <Shell kind="running" full={full}>
      <div className="split-head">
        {pack ? <p className="split-pack-name">{pack.name}</p> : null}
        <h1 className="split-title">{screen.title}</h1>
        <p className="split-status">{status}</p>
      </div>
      <div className="split-stage-block">
        <SeatOrbit
          pack={
            <VaultStage
              className="split-stage"
              spotlight={false}
              glow={hexToRgb(accentFor(pack?.price ?? 25))}
            >
              <div className="split-pack-art">
                {pack ? <PackArt pack={pack} accent={accentFor(pack.price)} /> : null}
              </div>
            </VaultStage>
          }
          seats={screen.seats.map((s, i) => seat(s, i))}
        />
        {full ? steps("split-steps split-steps-over") : null}
      </div>
      <div className="split-side">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {MONEY_BACK[screen.stage] ? (
          <p className="split-money-back">{MONEY_BACK[screen.stage]}</p>
        ) : screen.stage === "filling" ? (
          <Button variant="primary" className="split-invite" sweep onClick={() => void invite()}>
            <svg
              className="split-invite-icon"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" />
              <path d="M8 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2" />
            </svg>
            {copied ? "Link copied" : "Share invite"}
          </Button>
        ) : null}
        {MONEY_BACK[screen.stage] ? null : steps("split-steps split-steps-side")}
        {screen.stage === "filling" ? (
          <p className="split-page-rule">Bought when every answer is taken. Refunded if not in 30 min.</p>
        ) : null}
        {screen.paidBackBy !== undefined ? (
          // the Card may come out in a shape the rules cannot decide: the Players know what happens then, and when
          <p className="split-waiting">
            Usually a minute or two. If the Card cannot be decided, everyone is paid back by{" "}
            {formatDeadline(BigInt(screen.paidBackBy))}.
          </p>
        ) : null}
      </div>
    </Shell>
  );
}

function SeatTile({
  seat,
  mine,
  action,
}: {
  seat: Seat;
  mine: boolean;
  action?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  return (
    <div className={`split-seat${mine ? " mine" : ""}${seat.holder ? "" : " free"}`}>
      <span className="split-seat-label">{seat.label}</span>
      {seat.holder ? <span className="split-seat-holder">{seat.holder}</span> : null}
      <span className="split-seat-price">{formatPrice(BigInt(seat.price))}</span>
      {action ? (
        <Button size="text" className="split-seat-action" onClick={action.onClick} disabled={action.disabled}>
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}

/** `kind`: the seats while the split runs, or its result; wide screens lay each out in two columns (mockup B1). */
function Shell({
  children,
  busy,
  kind,
  full = false,
}: {
  children?: React.ReactNode;
  busy?: boolean;
  kind?: "running" | "result";
  /** The split is full: its pack is being bought and opened. */
  full?: boolean;
}) {
  return (
    <div className="page split-page-root">
      <SiteHeader />
      <main
        className={`split-page${kind ? ` split-page-${kind}` : ""}${full ? " full" : ""}`}
        aria-busy={busy || undefined}
      >
        {children}
      </main>
    </div>
  );
}
