"use client";

import { useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { loadCardInfo } from "@/lib/cardData";
import type { CardInfo } from "@/lib/cardInfo";
import { hexToRgb } from "@/lib/carousel";
import { joinSplitWithWallet } from "@/lib/packSplit/client";
import { getSplit } from "@/lib/packSplit/reads";
import type { SplitSummary } from "@/lib/packSplit/types";
import {
  formatPrice,
  formatWait,
  type Seat,
  type SeatAction,
  type SplitScreen,
  type SplitStage,
  seatAction,
  splitMissing,
  splitScreen,
} from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { readPacks } from "@/lib/readPacks";
import { cardPath, splitPackPath } from "@/lib/routes";
import { splitRipSeen } from "@/lib/splitRipSeen";
import { AnswerLabel } from "./AnswerLabel";
import { Button } from "./Button";
import { GlowSlab } from "./GlowSlab";
import { PackArt } from "./PackArt";
import { SplitPageSkeleton } from "./PackSkeletons";
import { SeatOrbit } from "./SeatOrbit";
import { SiteHeader } from "./SiteHeader";
import { SplitIcon } from "./SplitIcon";
import { SplitRip } from "./SplitRip";
import { VaultStage } from "./VaultStage";
import { useWallet } from "./WalletContext";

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
    const opened = Date.now();
    const read = () =>
      getSplit(address).then(
        (s) => {
          if (!live) return;
          if (!s && splitMissing(Date.now() - opened) === "waiting") return;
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
    void readPacks().then(
      (packs) => setPack(packs.find((p) => p.code === machine)),
      () => undefined,
    );
  }, [machine]);

  const decided = screen?.card;
  useEffect(() => {
    if (!decided) return;
    void loadCardInfo(decided).then(setCard, () => undefined);
  }, [decided]);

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
    } catch {}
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
            <SplitIcon name="invite" size={18} />
            {copied ? "Link copied" : "Share invite"}
          </Button>
        ) : null}
        {moneyBack || screen.stage === "filling" ? null : steps("split-steps split-steps-side")}
        {screen.stage === "filling" ? (
          <p className="split-page-rule">
            <SplitIcon name="refund" />
            Bought when full. Otherwise refunded.
          </p>
        ) : null}
        {screen.paidBackBy !== undefined ? (
          <p className="split-waiting">
            Usually a minute or two. Paid back by {formatDeadline(BigInt(screen.paidBackBy))} if the Card
            can't be decided.
          </p>
        ) : null}
      </div>
    </SplitShell>
  );
}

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
  machine: string | undefined;
  screen: SplitScreen & { card: string; winner: number };
  pack: Pack | undefined;
  card: CardInfo | undefined;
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
  invite: (label) => `Invite to this split · ${label}`,
  connect: (label, price) => `Connect a wallet to take ${label} for ${price}`,
};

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
      <AnswerLabel className="split-seat-label" label={seat.label} />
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

function SplitShell({
  children,
  busy,
  kind,
  full = false,
}: {
  children?: React.ReactNode;
  busy?: boolean;
  kind?: "running" | "result";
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
