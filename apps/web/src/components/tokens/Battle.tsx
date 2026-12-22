"use client";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { tileName } from "@/lib/cardName";
import { cardDataRead } from "@/lib/data/cards";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import type { GameResult } from "@/lib/games/result";
import type { BattleEnd, Play, PlayCard, Room, RoomPack } from "@/lib/games/rooms";
import { formatShareDollars } from "@/lib/money";
import { accentFor, categoryOf } from "@/lib/packs";
import { packPath, resultPath } from "@/lib/routes";
import { tokenSeal } from "@/lib/tokenMedallion";
import { Button } from "../Button";
import { CardImage } from "../CardImage";
import { PackArt } from "../PackArt";
import { MintLogo } from "./MintHeader";
import "./battle.css";

type Index = 0 | 1;
export type Identities = Record<string, { symbol: string; image?: string }>;
const dollars = (amount: string) => formatShareDollars(BigInt(amount)).replace(/\.00$/, "");
/** How long both Cards stand face to face before the winner is named. */
const FACE_OFF_MS = 4200;
/** A value starts to rise as its Card turns over, and lands with it. */
const RISE_AFTER_MS = 1100;
const RISE_MS = 1100;

export function BattleMark() {
  return (
    <svg
      className="room-shuffle"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 7 5 5-5 5M19 7l-5 5 5 5" />
    </svg>
  );
}

/** What a Player can lose, beside the button that starts it. */
export function BattleRules({ entry }: { entry?: string }) {
  return (
    <div className="battle-rules">
      {entry && <p className="battle-entry">Entry {entry}</p>}
      <p>Higher Buyback Price takes both Cards</p>
      <p className="battle-none">You can end with none</p>
      <p className="battle-tie">Exact tie: each keeps their own</p>
    </div>
  );
}

export function BattleRefunds({ pack }: { pack: RoomPack }) {
  return (
    <details className="room-receipts battle-refunds">
      <summary>Odds and refunds</summary>
      <ul>
        <li>
          <span>Both Packs</span>
          <a href={packPath(pack.code)}>See the odds</a>
        </li>
        <li>
          <span>The Battle can’t start</span>
          <strong>Your Entry back</strong>
        </li>
        <li>
          <span>A Pack doesn’t open in time</span>
          <strong>Your own Card, or your Pack’s price back</strong>
        </li>
        <li>
          <span>A Card you win doesn’t arrive</span>
          <strong>Its Pack’s price</strong>
        </li>
      </ul>
    </details>
  );
}

/** One Player's half of a Battle: what their own Pack held, whoever ends up with it. */
export type Side = {
  seat: Index;
  mint: string;
  /** "You", or the Player's short address. */
  who: string;
  card?: PlayCard;
  /** The Card can no longer be replaced by its Pack's price: it is sent, or Kasor holds it. */
  safe?: boolean;
  /** The Buyback Price the Vault signed for the Card: what the program compares. */
  value?: string;
  /** The Pack's price, paid in place of a Card that never arrived: to the winner, or without one to this Seat. */
  back?: string;
};
type Sides = [Side, Side];

export function playSides(room: Room, play: Play, end: BattleEnd, own: Index): Sides {
  const side = (seat: Index): Side => {
    const { state, card } = play.packs[seat];
    const { player, mint } = room.seats[seat];
    return {
      seat,
      mint,
      who: seat === own ? "You" : shortAddress(player),
      card,
      safe: state === "delivered" || state === "held",
      value: end.values[seat] ?? undefined,
      back: state === "compensated" || state === "returned" ? room.terms.packs[seat].price : undefined,
    };
  };
  return [side(own), side(own ? 0 : 1)];
}
export function resultSides(result: GameResult, end: BattleEnd, near: Index): Sides {
  const side = (seat: Index): Side => {
    const pull = result.pulls.find((p) => p.seat === seat);
    const { player, mint } = result.seats[seat];
    return {
      seat,
      mint,
      who: seat === result.you ? "You" : shortAddress(player),
      card: pull?.card ? { address: pull.card } : undefined,
      safe: pull?.state === "verified",
      value: end.values[seat] ?? undefined,
      back: pull?.state === "compensated" ? result.packs[seat].price : undefined,
    };
  };
  return [side(near), side(near ? 0 : 1)];
}

function useCard(card?: PlayCard) {
  const { data } = useQuery({ ...cardDataRead(card?.address ?? ""), enabled: !!card && !card.name });
  const full = card?.name ?? data?.fullName;
  const { name, grade } = full ? tileName(full) : { name: "Card" };
  return { name, grade, url: card?.image ?? data?.imageUrl };
}
function useIdentity(mint: string, identities?: Identities) {
  const known = identities?.[mint];
  const { data } = useQuery({ ...mintIdentityRead(mint), enabled: !known });
  return known ?? data;
}
function Mark({ mint, identities }: { mint: string; identities?: Identities }) {
  const { image } = useIdentity(mint, identities) ?? {};
  return <MintLogo key={image} image={image} size={48} />;
}
function Slab({ card, light }: { card: PlayCard; light?: boolean }) {
  const { name, url } = useCard(card);
  const picture = <CardImage card={card.address} url={url} name={name} />;
  return (
    <>
      {light && (
        <div className="battle-light" aria-hidden="true">
          {picture}
        </div>
      )}
      <div className="battle-slab">{picture}</div>
    </>
  );
}

/** A Pack with the logo of the token it is played for. */
export function Pouch({
  pack,
  mint,
  identities,
  sizes,
}: {
  pack: RoomPack;
  mint: string;
  identities?: Identities;
  sizes: string;
}) {
  const seal = tokenSeal(useIdentity(mint, identities));
  const price = Number(pack.price) / 1_000_000;
  const art = { ...pack, price, category: categoryOf(pack.code, pack.name) };
  return <PackArt pack={art} accent={accentFor(price)} {...seal} sizes={sizes} />;
}

/** Counts up to a Card's Buyback Price while the Card turns over. */
function Rising({ amount, still }: { amount: string; still?: boolean }) {
  const [part, setPart] = useState(1);
  useEffect(() => {
    if (still || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const from = performance.now() + RISE_AFTER_MS;
    function step(now: number) {
      const t = Math.min(1, Math.max(0, (now - from) / RISE_MS));
      setPart(1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [still]);
  if (part === 1) return dollars(amount);
  return dollars(String(Math.round((Number(amount) * part) / 1_000_000) * 1_000_000));
}

/** Two Players, their Packs, and the Card out of each. A Pack whose Card is not out yet stays closed. */
export function FaceOff({
  sides,
  packs,
  identities,
  title,
  still,
}: {
  sides: Sides;
  /** The Pack of each side. */
  packs: [RoomPack, RoomPack];
  identities?: Identities;
  title?: string;
  /** The Cards were out before this Player came: nothing is played again. */
  still?: boolean;
}) {
  return (
    <section className="face-off" data-still={still || undefined}>
      {title && <h1>{title}</h1>}
      {sides.map(({ seat, mint, who, card, value, back }, i) => (
        <div className="face-side" key={seat}>
          <p className="face-who">
            <Mark mint={mint} identities={identities} />
            <strong>{who}</strong>
          </p>
          <div className="face-art">
            <div className={card ? "face-torn" : back ? "face-shut face-back" : "face-shut"}>
              <Pouch pack={packs[i]} {...{ mint, identities }} sizes="(min-width: 900px) 240px, 150px" />
            </div>
            {card && <span className="face-burst" aria-hidden="true" />}
            {card && <Slab card={card} light />}
          </div>
          <strong className="face-value">
            {back ? `${dollars(back)} back` : value && <Rising amount={value} still={still} />}
          </strong>
        </div>
      ))}
    </section>
  );
}

function Pulled({
  side,
  label,
  graded,
  decided,
  identities,
}: {
  side: Side;
  label: string;
  graded?: boolean;
  /** Its value was in: a refund is a note beside the value, not instead of it. */
  decided?: boolean;
  identities?: Identities;
}) {
  const { name, grade } = useCard(side.card);
  const amount = side.back && !decided ? `${dollars(side.back)} back` : side.value && dollars(side.value);
  return (
    <div className="battle-pull">
      <p className="battle-who">
        <Mark mint={side.mint} identities={identities} />
        {label}
      </p>
      {side.card && (decided || !side.back) && <h2>{name}</h2>}
      {graded && grade && <p className="battle-grade">{grade}</p>}
      {amount && <strong className="battle-value">{amount}</strong>}
      {decided && side.back && <p className="battle-instead">No Card, {dollars(side.back)} instead</p>}
    </div>
  );
}

/** Who has which Card, from the near Seat's side: a win and a tie lead with the Cards, a loss and no Battle stay calm. */
export function BattleOutcome({
  winner,
  sides,
  pack,
  identities,
  score,
  children,
}: {
  pack: RoomPack;
  winner: BattleEnd["winner"];
  sides: Sides;
  identities?: Identities;
  /** What each pull added for its token. */
  score?: ReactNode;
  children: ReactNode;
}) {
  const [near, far] = sides;
  const mine = near.who === "You";
  const won = winner === near.seat;
  const kind = won ? "win" : winner === "tie" || winner === "none" ? winner : "loss";
  const decided = kind !== "none";
  const paid = sides.flatMap(({ back }) => (back ? [BigInt(back)] : []));
  const instead = dollars(String(paid.reduce((sum, amount) => sum + amount, 0n)));
  const prize = ["both Cards", `one Card and ${instead}`, instead][paid.length];
  const keeps = `${near.who} ${mine ? "keep your" : "keeps their"} own Card`;
  const refund = near.back && `${near.who} ${mine ? "get" : "gets"} ${dollars(near.back)} back`;
  const title = {
    win: prize[0].toUpperCase() + prize.slice(1),
    loss: `won ${prize}`,
    tie: refund ?? (far.back ? keeps : "Each keeps their own"),
    none:
      refund ?? (near.safe ? keeps : `${mine ? "Your" : "Their"} own Card, or ${dollars(pack.price)} back`),
  }[kind];
  const over = { win: `${near.who} won`, loss: undefined, tie: "Exact tie", none: "No Battle" }[kind];
  const label = {
    win: mine ? "Your Pack" : near.who,
    loss: `${near.who} pulled`,
    tie: near.who,
    none: near.who,
  }[kind];
  const pulls = [
    { side: near, label },
    { side: far, label: far.who },
  ];
  const cards = kind === "win" || kind === "tie";
  return (
    <section className="battle-end" data-kind={kind}>
      <div className="battle-title" role="status">
        {over && <p>{over}</p>}
        <h1>
          {kind === "loss" && <span className="battle-address">{far.who} </span>}
          {title}
        </h1>
      </div>
      {cards && (
        <div className="battle-cards">
          {sides.map(({ seat, mint, card, back }) => (
            <div className="battle-card" data-missing={!!back || undefined} key={seat}>
              {card ? (
                <Slab card={card} light={!back} />
              ) : (
                <div className={back && "battle-unopened"}>
                  <Pouch pack={pack} {...{ mint, identities }} sizes="(min-width: 900px) 240px, 150px" />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="battle-pulls">
        {sides.some(({ value, back }) => value && (decided || !back)) && (
          <p className="battle-measure">Buyback Price</p>
        )}
        {pulls.map((pull) =>
          cards ? (
            <Pulled key={pull.side.seat} {...pull} graded decided identities={identities} />
          ) : (
            <div
              className="battle-panel"
              data-missing={(decided && !!pull.side.back) || undefined}
              key={pull.side.seat}
            >
              {pull.side.card && (decided || !pull.side.back) ? (
                <Slab card={pull.side.card} />
              ) : (
                <div className="battle-unopened">
                  <Pouch pack={pack} mint={pull.side.mint} identities={identities} sizes="112px" />
                </div>
              )}
              <Pulled {...pull} decided={decided} identities={identities} />
            </div>
          ),
        )}
      </div>
      {score && <div className="battle-score">{score}</div>}
      <div className="battle-actions">{children}</div>
    </section>
  );
}

/** The reveal in the room: both Cards at once, then the winner. A Player who comes back sees the outcome at once. */
export function BattleReveal({
  room,
  play,
  end,
  seat,
  identities,
  instant,
  hold,
}: {
  room: Room;
  play: Play;
  end: BattleEnd;
  seat: Index;
  identities?: Identities;
  instant: boolean;
  /** Dev screens only: stay on the face-off. */
  hold?: boolean;
}) {
  const sides = playSides(room, play, end, seat);
  const { winner } = end;
  const [called, setCalled] = useState(instant && !hold);
  const facing = winner !== "none" && !called;
  useEffect(() => {
    if (!facing || hold) return;
    const timer = setTimeout(() => setCalled(true), FACE_OFF_MS);
    return () => clearTimeout(timer);
  }, [facing, hold]);
  if (facing)
    // The value decides, wherever the Card is: what was paid in its place comes with the outcome.
    return (
      <FaceOff
        title="Buyback Price"
        sides={[
          { ...sides[0], back: undefined },
          { ...sides[1], back: undefined },
        ]}
        packs={room.terms.packs}
        identities={identities}
      />
    );
  const won = play.packs.filter((_, i) => (winner === 0 || winner === 1 ? winner : i) === seat);
  const where = won.every(
    ({ state }) => state !== "unpaid" && state !== "paid" && state !== "opened" && state !== "held",
  )
    ? "In your wallet"
    : won.some(({ state }) => state === "held") && play.stage === "finished"
      ? "Kasor holds it for you until your wallet can take it"
      : winner === "none" && !sides[0].card
        ? "Waiting for your Card"
        : "On the way to your wallet";
  return (
    <BattleOutcome winner={winner} sides={sides} pack={room.terms.packs[0]} identities={identities}>
      {won.length > 0 && <p>{where}</p>}
      {play.stage === "finished" && (
        <Button variant="primary" href={resultPath(room.id, seat, "battle")}>
          See the result
        </Button>
      )}
    </BattleOutcome>
  );
}
