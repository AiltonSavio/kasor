"use client";
import { type ReactNode, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { NETWORK } from "@/lib/config";
import { explorerAddressUrl } from "@/lib/explorer";
import { entryAmount } from "@/lib/games/availability";
import type { Play, Room } from "@/lib/games/rooms";
import { formatCents, formatShareDollars } from "@/lib/money";
import { cardPath, packPath, resultPath } from "@/lib/routes";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { ExplorerIconLink, ExplorerLink } from "../ExplorerLink";
import { SplitIcon } from "../SplitIcon";
import { BattleRules } from "./Battle";
import "./roomPlay.css";

export type PlayAction = "share" | "take-back";
type Index = 0 | 1;
type Props = {
  room: Room;
  play: Play;
  /** This Player's Seat. */
  seat: Index;
  now: number;
  pending?: string;
  /** Whether this Player can send their friend the way in. */
  share?: boolean;
  copied?: boolean;
  /** Whether this Player's Card is in while their Pack is still shut on the page: nothing names it yet. */
  held?: boolean;
  /** The way to end a late Battle from this Player's own wallet. */
  finish?: ReactNode;
  onAction?: (action: PlayAction) => void;
};
const dollars = (price: string) => formatShareDollars(BigInt(price)).replace(/\.00$/, "");
const names: Record<string, string> = {
  open: "First Entry",
  join: "Second Entry",
  leave: "Entry returned",
  expire: "Entry returned",
  assignment: "Assignment asked for",
  unwind: "Room ended",
};
/** What a room's transaction did, in the Players' words. Kasor's own tidying up is left out. */
function receiptName(what: string, room: Room) {
  const index = Number(what.at(-1)) as Index;
  const kind = what.slice(0, -1);
  if (kind === "pay") return `${dollars(room.terms.packs[index].price)} Pack bought`;
  if (kind === "deliver" || kind === "send")
    return `Card from the ${dollars(room.terms.packs[index].price)} Pack delivered`;
  if (kind === "hold") return `Card from the ${dollars(room.terms.packs[index].price)} Pack kept safe`;
  if (kind === "owed") return `Paid back to ${shortAddress(room.seats[index].player)}`;
  return names[what];
}
const minutes = (ms: number) => `${Math.max(1, Math.ceil(ms / 60_000))} min`;

/** A Pack Battle's values must be in this long before its Cards are due. */
const VALUES_BEFORE_MS = 60 * 60_000;

/** A quiet button that opens what the room keeps out of the way. */
function RoomMore({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="quiet" className="room-more" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {title}
      </Button>
      <Dialog open={open} title={title} onClose={() => setOpen(false)}>
        {children}
      </Dialog>
    </>
  );
}
/** Each Pack's own odds, and what comes back when a room fails. */
export function RoomRefunds({ packs }: { packs: Room["terms"]["packs"] }) {
  return (
    <RoomMore title="Odds and refunds">
      <div className="room-receipts room-refunds">
        <ul>
          {packs.map(({ code, name, price }) => (
            <li key={code}>
              <span>50%: the {dollars(price)} Pack</span>
              <a href={packPath(code)}>
                See its odds<span className="visually-hidden">: {name}</span>
              </a>
            </li>
          ))}
          <li>
            <span>The room can’t start</span>
            <strong>Your Entry back</strong>
          </li>
          <li>
            <span>Your Card can’t be delivered</span>
            <strong>Your Pack’s price back</strong>
          </li>
        </ul>
      </div>
    </RoomMore>
  );
}
function words({ room, play, seat, now, held }: Props): { title: string; text?: string } {
  const battle = room.terms.mode === "battle";
  const entry = entryAmount(room.terms.entry);
  const rival = room.seats[1 - seat];
  const other = rival ? shortAddress(rival.player) : "The other Player";
  const [mine, theirs] = [play.entries[seat], play.entries[1 - seat]];
  const until = play.cutoff ?? room.cutoff;
  const left = until > now ? minutes(until - now) : undefined;
  const { stage } = play;
  if (play.leaving)
    return seat === 0
      ? { title: "Leaving the room", text: `Your ${entry} is on its way back.` }
      : { title: `${other} is leaving`, text: "This room is closing. You were not charged." };
  if (stage === "entry" || stage === "joining") {
    if (mine === "due") return { title: "This room is closing", text: "You were not charged." };
    if (mine === "sent" && stage === "entry")
      return { title: "Payment sent", text: "Waiting for the network. This takes about 15 seconds." };
    if (theirs === "sent" || mine === "sent")
      return { title: "Both Players are in", text: "Waiting for the network. This takes about 15 seconds." };
    return {
      title: room.kind === "private" ? "Waiting for your friend" : "Finding a Player",
      text: left
        ? `If nobody joins in ${left}, your ${entry} comes back.`
        : `Nobody joined. Your ${entry} is on its way back.`,
    };
  }
  if (stage === "paying") return { title: "Both Entries paid", text: "Buying both Packs." };
  if (stage === "assigning" && !battle)
    return { title: "Both Packs bought", text: "Choosing who gets which Pack." };
  if ((stage === "refunding" || stage === "refunded") && mine !== "paid")
    return { title: "This room did not start", text: "You were not charged." };
  if (stage === "refunding")
    return { title: "This room could not start", text: `Your ${entry} is on its way back.` };
  if (stage === "refunded")
    return { title: "This room did not start", text: `Your ${entry} is back in your wallet.` };
  if (battle) {
    const limit = Math.max(0, ...play.packs.map((p) => p.limit ?? 0));
    const rest = limit - VALUES_BEFORE_MS - now;
    return {
      title: "Both Packs bought",
      text:
        !limit || rest >= 100 * 60_000
          ? "Opening them together."
          : rest > 0
            ? `This is taking long. If it isn’t decided in ${minutes(rest)}, there is no Battle.`
            : "Time is up. Checking how it ended.",
    };
  }
  const pack = play.packs.findIndex((p) => p.seat === seat);
  const own = play.packs[pack];
  const price = dollars(room.terms.packs[pack]?.price ?? "0");
  if (own?.state === "compensated")
    return {
      title: `You got ${price} back`,
      text: "Your Pack’s Card could not be delivered, so you got the Pack’s price.",
    };
  if (own?.state === "returned")
    return { title: `You got ${price} back`, text: "You gave its Card up and kept the Pack’s price." };
  if (held) return { title: `You got the ${price} Pack`, text: "Opening it now." };
  const { card } = own ?? {};
  const value = card?.cents === undefined ? "" : `Insured at ${formatCents(BigInt(card.cents) * 10_000n)}, `;
  const place = (words: string) => (value ? value + words : `${words[0].toUpperCase()}${words.slice(1)}`);
  if (own?.state === "delivered")
    return {
      title: `You got ${card?.name ?? "a Card"}`,
      text: place("now in your wallet."),
    };
  if (own?.state === "held")
    return {
      title: `You got ${card?.name ?? "a Card"}`,
      text: "Kasor holds it for you until your wallet can take it.",
    };
  if (card) return { title: `You got ${card.name ?? "a Card"}`, text: place("on its way to your wallet.") };
  const late = own?.limit && own.limit - now < 100 * 60_000;
  return {
    title: `You got the ${price} Pack`,
    text: late
      ? `The Pack is taking long to open. If no Card comes in ${minutes(Math.max(0, own.limit ? own.limit - now : 0))}, you get ${price}.`
      : "Opening it now.",
  };
}

/** What a full room is doing for one of its two Players, from paying the Entry to the Card in their wallet. */
export function RoomPlay(props: Props) {
  const { room, play, seat, pending, share, copied, finish, onAction } = props;
  const { title, text } = words(props);
  const { stage } = play;
  const waiting = !play.leaving && seat === 0 && stage === "joining" && play.entries[1] === "due";
  const invite = share && !play.leaving && room.seats.length < 2 && (waiting || stage === "entry");
  const own = play.packs.find((p) => p.seat === seat);
  return (
    <>
      <div className="room-taken" role="status">
        <h2 key={title}>{title}</h2>
        {text && <p key={text}>{text}</p>}
      </div>
      {waiting && room.terms.mode === "battle" && <BattleRules />}
      <div className="room-actions">
        {invite && (
          <Button variant="primary" className="split-invite" onClick={() => onAction?.("share")}>
            <SplitIcon name="invite" size={18} />
            {copied ? "Link copied" : "Share invite"}
          </Button>
        )}
        {waiting && (
          <Button
            variant="quiet"
            disabled={!!pending}
            pending={pending === "take-back"}
            onClick={() => onAction?.("take-back")}
          >
            Take my Entry back
          </Button>
        )}
        {stage === "finished" && (
          <Button variant="primary" href={resultPath(room.id, seat, room.terms.mode)}>
            See the result
          </Button>
        )}
        {own?.state === "delivered" && own.card && (
          <Button href={cardPath(own.card.address)}>Keep or sell this Card</Button>
        )}
      </div>
      {finish}
      <Receipts room={room} play={play} />
    </>
  );
}

/** The room's transactions, both Pack orders and, in a Mystery Pack Room, the proof of who got which Pack. */
export function Receipts({ room, play }: { room: Room; play: Play }) {
  const receipts = play.receipts.flatMap(({ what, signature }) => {
    const name = receiptName(what, room);
    return name ? [{ name, signature }] : [];
  });
  if (!receipts.length && !play.proof) return null;
  const title = "Receipts and proof";
  const list = (
    <ul>
      {receipts.map(({ name, signature }) => (
        <li key={signature}>
          <span>{name}</span>
          <ExplorerLink signature={signature} network={NETWORK} what={name} />
        </li>
      ))}
      {play.packs.map(
        ({ order }, i) =>
          order && (
            <li key={order}>
              <span>{dollars(room.terms.packs[i].price)} Pack order</span>
              <code>{order}</code>
            </li>
          ),
      )}
      {play.proof && (
        <li>
          <span>Proof of who got which Pack</span>
          <ExplorerIconLink
            href={explorerAddressUrl(play.proof, NETWORK)}
            name="View the proof on the explorer"
            title={play.proof}
          />
        </li>
      )}
    </ul>
  );
  if (room.terms.mode === "battle")
    return (
      <details className="room-receipts">
        <summary>{title}</summary>
        {list}
      </details>
    );
  return (
    <RoomMore title={title}>
      <div className="room-receipts">{list}</div>
    </RoomMore>
  );
}
