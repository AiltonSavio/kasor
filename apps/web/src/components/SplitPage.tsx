"use client";

import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import type { CardInfo } from "@/lib/cardInfo";
import { hexToRgb } from "@/lib/carousel";
import { NETWORK } from "@/lib/config";
import { cardInfoRead } from "@/lib/data/cards";
import { usePackList } from "@/lib/data/packs";
import { useSplit } from "@/lib/data/splits";
import { joinSplitWithWallet } from "@/lib/packSplit/client";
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
import { splitRipSeen } from "@/lib/splitRipSeen";
import type { AppWallet } from "@/lib/wallet/types";
import { AnswerLabel } from "./AnswerLabel";
import { Button } from "./Button";
import { GlowSlab } from "./GlowSlab";
import { PackArt } from "./PackArt";
import { SplitPageSkeleton } from "./PackSkeletons";
import { SeatOrbit } from "./SeatOrbit";
import { SiteHeader } from "./SiteHeader";
import { SplitIcon } from "./SplitIcon";
import { SplitRip } from "./SplitRip";
import { useTokenPay } from "./TokenPaySheet";
import { VaultStage } from "./VaultStage";
import { useWallet } from "./WalletContext";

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
  const [busy, setBusy] = useState<number>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const { split, now, refresh } = useSplit(address, {
    ended: (held, at) => ENDED.includes(splitScreen(held, wallet?.address, at).stage),
  });
  const screen = split ? splitScreen(split, wallet?.address, now) : undefined;

  const machine = split?.machine;
  const pack = usePackList().packs?.find((p) => p.code === machine);

  const decided = screen?.card;
  const card = useQuery({ ...cardInfoRead(decided ?? ""), enabled: decided !== undefined }).data;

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
      await refresh();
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
  const running = {
    screen,
    pack,
    error,
    copied,
    taking: busy,
    hasWallet: wallet !== undefined,
    onInvite: () => void invite(),
    onConnect: openConnect,
  };
  if (wallet && screen.stage === "filling" && screen.mine === undefined) {
    return (
      <SplitRunningWithToken
        {...running}
        wallet={wallet}
        split={split}
        onTake={(i) => void take(i)}
        onTaken={() => void refresh()}
      />
    );
  }
  return <SplitRunning {...running} onTake={(i) => void take(i)} />;
}

/**
 * A shared split's page for a Player who can take a seat: "Pay with another token" asks for the seat, whose tap then opens
 * the token sheet for its price instead of paying in USDC.
 */
export function SplitRunningWithToken({
  wallet,
  split,
  onTake,
  onTaken,
  ...running
}: Omit<Parameters<typeof SplitRunning>[0], "token"> & {
  wallet: AppWallet;
  split: SplitSummary;
  onTaken: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [answer, setAnswer] = useState(0);
  const tokenPay = useTokenPay({
    purpose: "seat",
    wallet,
    payable: NETWORK === "mainnet",
    split,
    answer,
    onTaken,
  });
  const token = choosing ? (
    <p className="split-token-choose">
      Tap the seat you want to pay with a token.{" "}
      <Button variant="quiet" size="text" onClick={() => setChoosing(false)}>
        Cancel
      </Button>
    </p>
  ) : (
    <Button
      variant="quiet"
      size="text"
      className="split-token-link"
      disabled={running.taking !== undefined}
      onClick={() => setChoosing(true)}
    >
      Pay with another token ›
    </Button>
  );
  return (
    <>
      <SplitRunning
        {...running}
        token={token}
        onTake={(i) => {
          if (!choosing) return onTake(i);
          const seat = split.answers[i];
          if (!seat) return;
          setChoosing(false);
          setAnswer(i);
          tokenPay.show(BigInt(seat.price));
        }}
      />
      {tokenPay.sheet}
    </>
  );
}

export function SplitRunning({
  screen,
  pack,
  error,
  copied,
  taking,
  hasWallet,
  token,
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
  /** The way to pay a seat with a token, under the invite. */
  token?: ReactNode;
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
        {token}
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
