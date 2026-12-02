"use client";

import { useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { loadCardInfo } from "@/lib/cardData";
import { hexToRgb } from "@/lib/carousel";
import { getSplit, joinSplitWithWallet } from "@/lib/packSplit/client";
import type { SplitSummary } from "@/lib/packSplit/types";
import {
  formatPrice,
  formatWait,
  type Seat,
  type SeatAction,
  type SplitScreen,
  type SplitStage,
  seatAction,
  splitScreen,
} from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { cardPath, splitPackPath } from "@/lib/routes";
import type { CardInfo } from "@/lib/useYours";
import { Button } from "./Button";
import { GlowSlab } from "./GlowSlab";
import { PackArt } from "./PackArt";
import { SeatOrbit } from "./SeatOrbit";
import { SiteHeader } from "./SiteHeader";
import { SplitPageSkeleton } from "./Skeletons";
import { SplitIcon } from "./SplitIcon";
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
  refunding: "It didn't go ahead. Everyone's money is on its way back.",
  refunded: "It didn't go ahead. Everyone's money is back.",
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
      <SplitShell busy kind="running">
        <SplitPageSkeleton />
      </SplitShell>
    );
  }
  if (split === null || !screen) {
    return (
      <SplitShell>
        <p className="muted">This split could not be found.</p>
      </SplitShell>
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
    return (
      <SplitResult
        split={address}
        machine={machine}
        screen={{ ...screen, card: screen.card, winner: screen.winner }}
        pack={pack}
        card={card}
        rip={rip}
        onHandOver={() => {
          // the result starts at its top, as the Card lands on its slab, whatever the page scrolled to before
          window.scrollTo({ top: 0 });
          setRip("handed");
        }}
        onRipDone={() => setRip("done")}
      />
    );
  }
  return (
    <SplitRunning
      screen={screen}
      pack={pack}
      error={error}
      copied={copied}
      taking={busy}
      hasWallet={wallet !== undefined}
      onTake={(i) => void take(i)}
      onInvite={() => void invite()}
      onConnect={openConnect}
    />
  );
}

/**
 * A split while it fills and runs (ticket 77 mockup 2A, ticket 109 P1b): the seats circling the pack with the time left under
 * it, a free seat pressed to take or invite, then the steps once it is full.
 */
export function SplitRunning({
  screen,
  pack,
  error,
  copied,
  taking,
  hasWallet,
  onTake,
  onInvite,
  onConnect,
}: {
  screen: SplitScreen;
  pack: Pack | undefined;
  error: string | undefined;
  copied: boolean;
  /** The seat being taken. */
  taking: number | undefined;
  hasWallet: boolean;
  onTake: (answer: number) => void;
  onInvite: () => void;
  onConnect: () => void;
}) {
  const press = { take: onTake, invite: onInvite, connect: onConnect };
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
  const moneyBack = MONEY_BACK[screen.stage];
  return (
    <SplitShell kind="running" full={full}>
      <div className="split-head">
        {pack ? <p className="split-pack-name">{pack.name}</p> : null}
        <h1 className="split-title">{screen.title}</h1>
        <p className="split-status">
          {screen.taken} of {screen.of}
          <span className="visually-hidden"> taken</span>
        </p>
      </div>
      <div className="split-stage-block">
        <SeatOrbit
          pack={
            <VaultStage
              className="split-stage"
              spotlight={false}
              glow={hexToRgb(accentFor(pack?.price ?? 25))}
            >
              <div className="split-pack-hold">
                <div className="split-pack-art">
                  {pack ? <PackArt pack={pack} accent={accentFor(pack.price)} /> : null}
                </div>
                {screen.fillsIn !== undefined ? (
                  <p className="split-countdown">
                    <span className="visually-hidden">Fills in </span>
                    {formatWait(screen.fillsIn)}
                  </p>
                ) : null}
              </div>
            </VaultStage>
          }
          backdrop={full}
          seats={screen.seats.map((s, i) => {
            const action = seatAction(screen, i, hasWallet);
            return (
              <SeatTile
                key={s.label}
                seat={s}
                mine={i === screen.mine}
                action={action}
                taking={taking === i}
                disabled={action === "take" && taking !== undefined}
                onPress={action ? () => press[action](i) : undefined}
              />
            );
          })}
        />
        {full ? steps("split-steps split-steps-over") : null}
      </div>
      <div className="split-side">
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {moneyBack ? (
          <p className="split-money-back">
            <SplitIcon name="refund" />
            {moneyBack}
          </p>
        ) : screen.stage === "filling" ? (
          <Button variant="primary" className="split-invite" sweep onClick={onInvite}>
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
        {moneyBack || screen.stage === "filling" ? null : steps("split-steps split-steps-side")}
        {screen.stage === "filling" ? (
          <p className="split-page-rule">
            <SplitIcon name="refund" />
            Refunded if it doesn't fill
          </p>
        ) : null}
        {screen.paidBackBy !== undefined ? (
          // the Card may come out in a shape the rules cannot decide: the Players know what happens then, and when
          <p className="split-waiting">
            Usually a minute or two. Paid back by {formatDeadline(BigInt(screen.paidBackBy))} if the Card
            can't be decided.
          </p>
        ) : null}
      </div>
    </SplitShell>
  );
}

/** A decided split (ticket 77 mockup 3A, ticket 109 P1c): the Card, the true answer and whose the Card is. */
export function SplitResult({
  split,
  machine,
  screen,
  pack,
  card,
  rip,
  onHandOver,
  onRipDone,
}: {
  split: string;
  /** The split's pack code, for Split another pack. */
  machine: string | undefined;
  screen: SplitScreen & { card: string; winner: number };
  pack: Pack | undefined;
  card: CardInfo | undefined;
  /** The holder's one look at the Card coming out of the pack; the words wait under it, then rise in. */
  rip: "on" | "handed" | "done" | undefined;
  onHandOver: () => void;
  onRipDone: () => void;
}) {
  const truth = screen.seats[screen.winner];
  const verdict =
    screen.stage === "won"
      ? "Yours"
      : screen.stage === "lost"
        ? "Not this time"
        : `${truth?.holder ?? "Its holder"}'s`;
  return (
    <SplitShell kind="result">
      {rip === "on" && pack ? (
        <SplitRip
          split={split}
          pack={pack}
          card={screen.card}
          info={card}
          onHandOver={onHandOver}
          onDone={onRipDone}
        />
      ) : null}
      <VaultStage className="split-reveal" glow={hexToRgb(accentFor(pack?.price ?? 25))}>
        <div className="split-reveal-card">
          <GlowSlab card={screen.card} url={card?.imageUrl} name={card?.name ?? "The Card"} ring />
        </div>
      </VaultStage>
      <div className={`split-result${rip === "on" ? " waiting" : rip === "handed" ? " arriving" : ""}`}>
        <p className="split-truth">
          <SplitIcon name="check" size={18} />
          <span className="visually-hidden">True answer: </span>
          {truth?.label}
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
    </SplitShell>
  );
}

const SEAT_WORDS: Record<SeatAction, (label: string, price: string) => string> = {
  take: (label, price) => `Take ${label} for ${price}`,
  invite: (label) => `Invite someone to take ${label}`,
  connect: (label, price) => `Connect a wallet to take ${label} for ${price}`,
};

/** A seat: a taken one shows its holder; a free one its price, and the whole seat is the button that takes or invites. */
function SeatTile({
  seat,
  mine,
  action,
  taking,
  disabled,
  onPress,
}: {
  seat: Seat;
  mine: boolean;
  action: SeatAction | undefined;
  taking: boolean;
  disabled: boolean;
  onPress: (() => void) | undefined;
}) {
  const price = formatPrice(BigInt(seat.price));
  const body = (
    <>
      <span className="split-seat-label">{seat.label}</span>
      {seat.holder ? (
        <span className="split-seat-holder">
          <SplitIcon name="check" size={16} />
          {seat.holder}
        </span>
      ) : (
        <span className="split-seat-price">
          {action ? <SplitIcon name={action === "invite" ? "invite" : "add"} size={18} /> : null}
          {taking ? "Taking…" : price}
        </span>
      )}
    </>
  );
  const className = `split-seat${mine ? " mine" : ""}${seat.holder ? "" : " free"}`;
  if (!action || !onPress) return <div className={className}>{body}</div>;
  return (
    <button
      type="button"
      className={className}
      aria-label={SEAT_WORDS[action](seat.label, price)}
      aria-busy={taking || undefined}
      disabled={disabled}
      onClick={onPress}
    >
      {body}
    </button>
  );
}

/** `kind`: the seats while the split runs, or its result; wide screens lay each out in two columns (mockup B1). */
function SplitShell({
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
