"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import type { CardInfo } from "@/lib/cardInfo";
import { hexToRgb } from "@/lib/carousel";
import { NETWORK } from "@/lib/config";
import { useCardOffer } from "@/lib/data/cardLending";
import { cardInfoRead } from "@/lib/data/cards";
import { SHOWN_FOR } from "@/lib/data/client";
import { usePackList } from "@/lib/data/packs";
import { splitRead, useFillingSplits, useSplit } from "@/lib/data/splits";
import { joinSplitWithWallet, MoveUnsure, moveSplitWithWallet } from "@/lib/packSplit/client";
import { type Waiting, waitingMatch } from "@/lib/packSplit/offer";
import { arriveAt, arrivedAt, EARLIER_SEAT, EarlierSeat, forgetSeat } from "@/lib/packSplit/paidSeat";
import { viewerToken } from "@/lib/packSplit/seatToken";
import type { SplitSummary } from "@/lib/packSplit/types";
import {
  formatPrice,
  type Seat,
  type SeatAction,
  type SplitScreen,
  type SplitStage,
  seatAction,
  splitScreen,
} from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import type { PackMark } from "@/lib/pouchFace";
import { cardRarity, tierStyle } from "@/lib/rarity";
import { cardPath, HOME, splitPath } from "@/lib/routes";
import { splitRipSeen } from "@/lib/splitRipSeen";
import { preloadTreasury } from "@/lib/stageArt";
import { mintPath, splitReturn } from "@/lib/tokenPack/mintPath";
import type { AppWallet } from "@/lib/wallet/types";
import { Button } from "./Button";
import { GlowSlab } from "./GlowSlab";
import { InPlace } from "./InPlace";
import { PackArt } from "./PackArt";
import { SplitPageSkeleton } from "./PackSkeletons";
import { useOffersOnScreen } from "./PageOffers";
import { SiteHeader } from "./SiteHeader";
import { SplitIcon } from "./SplitIcon";
import { SplitRip } from "./SplitRip";
import { SeatCount, SplitTicket } from "./SplitTicket";
import { ToastOf, useToastOf } from "./Toasts";
import { useTokenPay } from "./TokenPaySheet";
import { useTokenSeal } from "./useTokenSeal";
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
  reimbursing: "No Card confirmed. Reimbursement pending.",
  reimbursed: "No Card confirmed. Everyone was reimbursed.",
};

/** The way back to the Packs of the token the viewer plays for. */
function packsOf({ context, machine }: SplitSummary, token: string | undefined) {
  if (!context) return undefined;
  return !token || token === context.mint ? splitReturn(context, machine) : mintPath(token, machine);
}

/** `from`: the token of the page the viewer comes from, which they play for if they take a Seat here. */
export function SplitPage({ split: address, from }: { split: string; from?: string }) {
  useOffersOnScreen({ split: true, borrow: false, ripAgain: false });
  const client = useQueryClient();
  const { wallet, openConnect } = useWallet();
  const [pending, setPending] = useState<{ answer: number; owner: string }>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [moving, setMoving] = useState(false);
  /** The Split a move that could not be confirmed was for. */
  const [sentTo, setSentTo] = useState<string>();
  const router = useRouter();
  const { split, now, refresh } = useSplit(address, {
    ended: (held, at) => ENDED.includes(splitScreen(held, wallet?.address, at).stage),
  });
  const screen = split ? splitScreen(split, wallet?.address, now) : undefined;

  const machine = split?.machine;
  const token = split?.context && viewerToken(split, wallet?.address, from);
  const pack = usePackList().packs?.find((p) => p.code === machine);

  const alone =
    split?.context && screen?.stage === "filling" && screen.mine !== undefined && screen.taken === 1;
  const open = useFillingSplits(alone ? machine : undefined);
  const match = split && alone ? waitingMatch(split, wallet?.address, open.filling, open.now) : undefined;

  const there = useQuery({
    ...splitRead(sentTo ?? ""),
    enabled: sentTo !== undefined,
    refetchInterval: SHOWN_FOR.split,
  }).data;
  const arrived = sentTo && there?.answers.some((a) => a.holder === wallet?.address) ? sentTo : undefined;
  useEffect(() => {
    if (arrived) router.replace(splitPath(arrived, token));
  }, [arrived, router, token]);

  const [broughtTo, setBroughtTo] = useState<string>();
  useEffect(() => {
    if (arrivedAt(address)) setBroughtTo(address);
  }, [address]);
  useToastOf(broughtTo === address && EARLIER_SEAT, "warning");

  const seated = screen?.mine !== undefined ? wallet?.address : undefined;
  useEffect(() => {
    if (seated) forgetSeat(seated, address);
  }, [seated, address]);

  const decided = screen?.card;
  const { offer } = useCardOffer(
    decided ?? "",
    wallet?.address,
    !!decided && screen?.stage === "won" && !split?.context,
    false,
  );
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
        <InPlace because="screen">This split could not be found.</InPlace>
      </SplitShell>
    );
  }

  async function take(answer: number) {
    if (!wallet || !split) return;
    setPending({ answer, owner: wallet.address });
    setError(undefined);
    try {
      if (split.context) await joinSplitWithWallet(wallet, split, answer, { client, token: from });
      else await joinSplitWithWallet(wallet, split, answer);
      await refresh();
    } catch (e) {
      setPending(undefined);
      if (e instanceof EarlierSeat && e.split !== address) return router.push(splitPath(arriveAt(e)));
      if (e instanceof EarlierSeat) void refresh();
      setError(e instanceof Error ? e.message : "The seat could not be taken.");
    }
  }

  async function move(to: Waiting) {
    if (!wallet || !split) return;
    setMoving(true);
    setError(undefined);
    try {
      await moveSplitWithWallet(wallet, split, to, { client, token });
      router.replace(splitPath(to.split.address, token));
    } catch (e) {
      setMoving(false);
      if (e instanceof EarlierSeat) return router.replace(splitPath(arriveAt(e), token));
      if (e instanceof MoveUnsure) setSentTo(to.split.address);
      setError(e instanceof Error ? e.message : "The splits could not be brought together.");
      void refresh();
    }
  }

  async function invite() {
    // Without the token this Player came with: a friend is not asked to play for it.
    const url = new URL(splitPath(address), window.location.href).href;
    try {
      if (navigator.share) await navigator.share({ title: screen?.title, url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      }
    } catch {}
  }

  const back = packsOf(split, token);
  if (screen.card !== undefined && screen.winner !== undefined) {
    return (
      <SplitResult
        canBorrow={offer.ok}
        back={back}
        token={token}
        split={address}
        machine={machine}
        rarity={split.outcome?.rarity}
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
    back,
    token,
    screen,
    pack,
    error,
    copied,
    taking:
      pending &&
      pending.owner === wallet?.address &&
      !screen.seats[pending.answer]?.holder &&
      screen.stage === "filling"
        ? pending.answer
        : undefined,
    hasWallet: wallet !== undefined,
    onInvite: () => void invite(),
    ...((match || moving) && { together: { moving, onMove: () => match && void move(match) } }),
    onConnect: openConnect,
  };
  if (wallet && !split.context) {
    return (
      <SplitRunningWithToken
        {...running}
        wallet={wallet}
        split={split}
        onTake={(i) => void take(i)}
        onTaken={(answer) => {
          setPending({ answer, owner: wallet.address });
          void refresh();
        }}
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
}: Omit<Parameters<typeof SplitRunning>[0], "tokenPay"> & {
  wallet: AppWallet;
  split: SplitSummary;
  onTaken: (answer: number) => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const [answer, setAnswer] = useState(0);
  const sheet = useTokenPay({
    purpose: "seat",
    wallet,
    payable: NETWORK === "mainnet",
    split,
    answer,
    onTaken: () => onTaken(answer),
  });
  if (running.screen.stage !== "filling" || running.screen.mine !== undefined)
    return <SplitRunning {...running} onTake={onTake} />;
  const tokenPay = choosing ? (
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
        tokenPay={tokenPay}
        onTake={(i) => {
          if (!choosing) return onTake(i);
          const seat = split.answers[i];
          if (!seat) return;
          setChoosing(false);
          setAnswer(i);
          sheet.show(BigInt(seat.price));
        }}
      />
      {sheet.sheet}
    </>
  );
}

export function SplitRunning({
  back,
  token,
  screen,
  pack,
  error,
  copied,
  taking,
  hasWallet,
  tokenPay,
  together,
  onTake,
  onInvite,
  onConnect,
}: {
  back?: string | undefined;
  /** The token on the viewer's Pack. */
  token?: string | undefined;
  screen: SplitScreen;
  pack: Pack | undefined;
  error: string | undefined;
  copied: boolean;
  taking: number | undefined;
  hasWallet: boolean;
  /** The way to pay a seat with a token, under the invite. */
  tokenPay?: ReactNode;
  /** Another Player waits in a Split of their own, which this one can join with the same Answer. */
  together?: { moving: boolean; onMove: () => void };
  onTake: (answer: number) => void;
  onInvite: () => void;
  onConnect: () => void;
}) {
  const { seal } = useTokenSeal(token);
  const press = { take: onTake, invite: onInvite, connect: onConnect };
  const stepAt = STEPS.findIndex((s) => s.stage === screen.stage);
  const steps = (
    <ol className="split-steps">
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
  const moneyBack = MONEY_BACK[screen.stage];
  const inviting = (
    <>
      <SplitIcon name="invite" size={18} />
      {copied ? "Link copied" : "Share invite"}
    </>
  );
  return (
    <SplitShell kind="running">
      <div className="split-head">
        {back && (
          <Button size="compact" href={back}>
            Back to Packs
          </Button>
        )}
        {pack ? <p className="split-pack-name">{pack.name}</p> : null}
        <h1 className="split-title">{screen.title}</h1>
        <div className="split-status" aria-live="polite">
          <SeatCount taken={screen.taken} of={screen.of} left={screen.fillsIn} />
        </div>
      </div>
      <div className="split-stage-block">
        <VaultStage className="split-stage" spotlight={false} glow={hexToRgb(accentFor(pack?.price ?? 25))}>
          <div className="split-pack-art">
            {pack ? <PackArt pack={pack} accent={accentFor(pack.price)} {...seal} /> : null}
          </div>
        </VaultStage>
      </div>
      <div className="split-side">
        {together ? (
          <div className="split-together">
            <p>
              Another Player is waiting. <span>Same answer, nothing more to pay.</span>
            </p>
            <Button
              variant="primary"
              pending={together.moving}
              disabled={together.moving}
              onClick={together.onMove}
            >
              Join them
            </Button>
          </div>
        ) : null}
        <div className="split-ledger">
          {screen.seats.map((s, i) => {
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
        </div>
        <ToastOf words={error} />
        {moneyBack ? (
          <p className="split-money-back">
            <SplitIcon name="refund" />
            {moneyBack}
          </p>
        ) : screen.stage === "filling" ? (
          together ? (
            <Button variant="quiet" className="split-invite" disabled={together.moving} onClick={onInvite}>
              {inviting}
            </Button>
          ) : (
            <Button variant="primary" className="split-invite" sweep onClick={onInvite}>
              {inviting}
            </Button>
          )
        ) : null}
        {tokenPay}
        {moneyBack || screen.stage === "filling" ? null : steps}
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

const MARK_WAIT_MS = 3_000;
/**
 * The mark the opening's Pack keeps: the scene would start again if it changed. Undefined until the token is read, for
 * three seconds at most, as the result is hidden until the opening starts.
 */
function useRipMark(token: string | undefined): PackMark | undefined {
  const { seal, settled } = useTokenSeal(token);
  const [mark, setMark] = useState<PackMark>();
  useEffect(() => {
    if (settled) setMark((kept) => kept ?? seal);
  }, [settled, seal]);
  useEffect(() => {
    const timer = setTimeout(() => setMark((kept) => kept ?? {}), MARK_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return mark;
}

export function SplitResult({
  canBorrow,
  back,
  token,
  split,
  rarity,
  machine,
  screen,
  pack,
  card,
  rip,
  onHandOver,
  onRipDone,
}: {
  split: string;
  rarity?: string;
  machine: string | undefined;
  /** The way back to the viewer's Packs: none for a Split opened from no token page. */
  back?: string | undefined;
  /** The token on the viewer's Pack. */
  token?: string | undefined;
  canBorrow?: boolean;
  screen: SplitScreen & { card: string; winner: number };
  pack: Pack | undefined;
  card: CardInfo | undefined;
  rip: "on" | "handed" | "done" | undefined;
  onHandOver: () => void;
  onRipDone: () => void;
}) {
  const mark = useRipMark(token);
  const ripping = rip === "on" && pack !== undefined;
  const wonRarity = cardRarity({ rarity }, undefined);
  const tier = wonRarity?.tier;
  preloadTreasury();
  const truth = screen.seats[screen.winner];
  const mine = screen.mine === undefined ? undefined : screen.seats[screen.mine];
  const verdict =
    screen.stage === "won"
      ? "Yours"
      : screen.stage === "lost"
        ? "Not this time"
        : `${truth?.holder ?? "Its holder"}'s`;
  return (
    <SplitShell kind="result">
      {ripping && mark ? (
        <SplitRip
          split={split}
          pack={pack}
          seal={mark}
          playedFor={truth?.token}
          card={screen.card}
          info={card}
          rarity={wonRarity}
          onHandOver={onHandOver}
          onDone={onRipDone}
        />
      ) : null}
      <div
        className={`split-reveal${ripping && !mark ? " sealed" : ""}`}
        style={tier ? tierStyle(tier) : undefined}
      >
        <div className="split-reveal-card">
          <GlowSlab
            card={screen.card}
            url={card?.imageUrl}
            name={card?.name ?? "The Card"}
            ribbonFrom={{ card: screen.card }}
          />
        </div>
      </div>
      <div className={`split-result${ripping ? " waiting" : rip === "handed" ? " arriving" : ""}`}>
        <p className="split-truth">
          <SplitIcon name="check" size={18} />
          {screen.stage === "won" ? "Your answer · " : "Winning answer · "}
          {truth?.label}
        </p>
        {mine && screen.stage === "lost" ? (
          <p className="split-card-name">Your answer · {mine.label}</p>
        ) : null}
        <h1 className="split-verdict">{verdict}</h1>
        {card ? <p className="split-card-name">{card.name}</p> : null}
        <div className="split-actions">
          {back && <Button href={back}>Back to Packs</Button>}
          {screen.stage === "won" ? (
            <>
              {!back && canBorrow && (
                <Button variant="primary" href={`${cardPath(screen.card)}/trade`}>
                  Borrow against it
                </Button>
              )}
              <Button href={cardPath(screen.card)}>See your Card</Button>
            </>
          ) : machine && !back ? (
            <Button variant="primary" href={HOME}>
              Find a token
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
    <SplitTicket
      label={seat.label}
      price={price}
      mark={seat.holder ? "ticked" : undefined}
      token={seat.token}
      note={
        mine ? (
          "Your answer"
        ) : seat.holder ? (
          <span title={seat.holder}>
            Taken<span className="visually-hidden"> by {seat.holder}</span>
          </span>
        ) : taking ? (
          "Pending"
        ) : action ? (
          <>
            <SplitIcon name={action === "invite" ? "invite" : "add"} size={16} />
            {action === "invite" ? "Invite" : "Take"}
          </>
        ) : null
      }
    />
  );
  const className = `split-seat${mine ? " mine" : ""}${seat.holder ? "" : " free"}`;
  if (!action || !onPress) return <div className={className}>{body}</div>;
  return (
    <button
      type="button"
      className={className}
      aria-label={taking ? `Pending · ${seat.label} · ${price}` : SEAT_WORDS[action](seat.label, price)}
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
}: {
  children?: React.ReactNode;
  busy?: boolean;
  kind?: "running" | "result";
}) {
  return (
    <div className="page split-page-root">
      <SiteHeader />
      <main className={`split-page${kind ? ` split-page-${kind}` : ""}`} aria-busy={busy || undefined}>
        {children}
      </main>
    </div>
  );
}
