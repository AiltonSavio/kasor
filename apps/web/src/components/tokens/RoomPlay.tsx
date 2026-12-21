"use client";
import { shortAddress } from "@/lib/accountMenu";
import { NETWORK } from "@/lib/config";
import { explorerAddressUrl } from "@/lib/explorer";
import { entryAmount } from "@/lib/games/availability";
import type { Play, Room } from "@/lib/games/rooms";
import { formatCents, formatShareDollars } from "@/lib/money";
import { cardPath, packPath, resultPath } from "@/lib/routes";
import { Button } from "../Button";
import { ExplorerIconLink, ExplorerLink } from "../ExplorerLink";
import { BattleRefunds, BattleRules } from "./Battle";
import "./roomPlay.css";

export type PlayAction = "pay" | "take-back";
type Index = 0 | 1;
type Props = {
  room: Room;
  play?: Play;
  /** This Player's Seat. */
  seat: Index;
  now: number;
  pending?: string;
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

/** What a Player may get, and what comes back when it fails, before they pay. */
function Terms({ room }: { room: Room }) {
  return (
    <>
      <ul className="room-odds" aria-label="What you can get">
        {room.terms.packs.map(({ code, name, price }) => (
          <li key={code}>
            <a href={packPath(code)}>
              <strong>50%</strong>
              <span>{dollars(price)} Pack</span>
              <small>
                See its odds<span className="visually-hidden">: {name}</span>
              </small>
            </a>
          </li>
        ))}
      </ul>
      <details className="room-receipts">
        <summary>Refunds</summary>
        <ul>
          <li>
            <span>The room can’t start</span>
            <strong>Your Entry back</strong>
          </li>
          <li>
            <span>Your Card can’t be delivered</span>
            <strong>Your Pack’s price back</strong>
          </li>
        </ul>
      </details>
    </>
  );
}
function words({ room, play, seat, now }: Props): { title: string; text?: string } {
  const battle = room.terms.mode === "battle";
  const entry = entryAmount(room.terms.entry);
  const other = shortAddress(room.seats[1 - seat].player);
  const [mine, theirs] = [play?.entries[seat] ?? "due", play?.entries[1 - seat] ?? "due"];
  const left = play?.cutoff && play.cutoff > now ? minutes(play.cutoff - now) : undefined;
  const stage = play?.stage ?? "entry";
  if (play?.leaving)
    return seat === 0
      ? { title: "Leaving the room", text: `Your ${entry} is on its way back.` }
      : { title: `${other} is leaving`, text: "This room is closing. You were not charged." };
  if (stage === "entry" || stage === "joining") {
    if (mine === "sent")
      return { title: "Payment sent", text: "Waiting for the network. This takes about 15 seconds." };
    if (mine === "paid")
      return {
        title: theirs === "sent" ? `${other} is paying` : `Waiting for ${other} to pay`,
        text: left && `If they don’t pay in ${left}, your ${entry} comes back.`,
      };
    if (seat === 0)
      return {
        title: "Both seats taken",
        text: battle ? undefined : `Pay ${entry} for one of these two Packs, chosen at random.`,
      };
    if (theirs === "paid")
      return {
        title: `${other} paid`,
        text: left ? `Pay ${entry} within ${left} to play.` : `Pay ${entry} to play.`,
      };
    return { title: "Both seats taken", text: `${other} pays first. You pay next.` };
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
    const limit = Math.max(0, ...(play?.packs ?? []).map((p) => p.limit ?? 0));
    const late = limit && limit - now < 100 * 60_000;
    return {
      title: "Both Packs bought",
      text: late
        ? `This is taking long. If it isn’t decided in ${minutes(Math.max(0, limit - now))}, there is no Battle.`
        : "Opening them together.",
    };
  }
  const pack = play?.packs.findIndex((p) => p.seat === seat) ?? 0;
  const own = play?.packs[pack];
  const price = dollars(room.terms.packs[pack]?.price ?? "0");
  if (own?.state === "compensated")
    return {
      title: `You got ${price} back`,
      text: "Your Pack’s Card could not be delivered, so you got the Pack’s price.",
    };
  if (own?.state === "returned")
    return { title: `You got ${price} back`, text: "You gave its Card up and kept the Pack’s price." };
  const { card } = own ?? {};
  const value =
    card?.cents === undefined ? "" : ` Insured value ${formatCents(BigInt(card.cents) * 10_000n)}.`;
  if (own?.state === "delivered")
    return {
      title: `You got ${card?.name ?? "a Card"}`,
      text: `From the ${price} Pack, now in your wallet.${value}`,
    };
  if (own?.state === "held")
    return {
      title: `You got ${card?.name ?? "a Card"}`,
      text: "Kasor holds it for you until your wallet can take it.",
    };
  if (card) return { title: `You got ${card.name ?? "a Card"}`, text: `On its way to your wallet.${value}` };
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
  const { room, play, seat, pending, onAction } = props;
  const { title, text } = words(props);
  const stage = play?.stage ?? "entry";
  const mine = play?.entries[seat] ?? "due";
  const canPay = !play?.leaving && mine === "due" && (seat === 0 ? stage === "entry" : stage === "joining");
  const alone = !play?.leaving && seat === 0 && stage === "joining" && play?.entries[1] === "due";
  const own = play?.packs.find((p) => p.seat === seat);
  const battle = room.terms.mode === "battle";
  const due = canPay || (stage === "entry" && mine === "due");
  const left = play?.cutoff && play.cutoff > props.now ? ` · ${minutes(play.cutoff - props.now)} left` : "";
  return (
    <>
      {battle && canPay ? (
        seat === 1 && (
          <p className="battle-turn" role="status">
            {shortAddress(room.seats[0].player)} paid{left}
          </p>
        )
      ) : (
        <div className="room-taken" role="status">
          <h2>{title}</h2>
          {text && <p>{text}</p>}
        </div>
      )}
      {battle && due && <BattleRules />}
      <div className="room-actions">
        {canPay && (
          <Button
            variant="primary"
            disabled={!!pending}
            pending={pending === "pay"}
            onClick={() => onAction?.("pay")}
          >
            Pay {entryAmount(room.terms.entry)}
          </Button>
        )}
        {alone && (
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
          <Button variant="primary" href={resultPath(room.id, seat)}>
            See the result
          </Button>
        )}
        {own?.state === "delivered" && own.card && (
          <Button href={cardPath(own.card.address)}>Keep or sell this Card</Button>
        )}
      </div>
      {due && (battle ? <BattleRefunds pack={room.terms.packs[0]} /> : <Terms room={room} />)}
      {play && <Receipts room={room} play={play} />}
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
  return (
    <details className="room-receipts">
      <summary>Receipts and proof</summary>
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
    </details>
  );
}
