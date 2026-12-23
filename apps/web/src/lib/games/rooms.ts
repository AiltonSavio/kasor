import type { Network } from "../config";

export type RoomPack = { code: string; name: string; price: string };
export type Terms = {
  network: Network;
  version: number;
  /** `room`: a Mystery Pack Room. `battle`: the same Pack twice, and the higher value takes both Cards. */
  mode: "room" | "battle";
  packs: [RoomPack, RoomPack];
  entry: string;
  hash: string;
};
export type Room = {
  id: string;
  kind: "public" | "private";
  state: "waiting" | "reserved" | "expired" | "cancelled" | "finished";
  code: string;
  mint: string;
  terms: Terms;
  cutoff: number;
  seats: Seat[];
  mine?: { index: number };
};
/** Whether a game is still to be played or being played. */
export const isOn = (room: Room) => room.state === "waiting" || room.state === "reserved";
export type Seat = { player: string; mint: string };
/** A finished room, as one of its two Players comes back to it. */
export type Again = { id: string; entry: string; you: Seat; rival: Seat };
export type RoomResult = {
  again?: Again;
  /** The room from its first Entry on. */
  play?: Play;
  /** Whether this server takes Entries now. */
  paying?: boolean;
  room?: Room;
  pricesChanged?: boolean;
  terms?: Terms;
  secret?: string;
  error?:
    | "TermsChanged"
    | "StaleReservation"
    | "NotToken"
    | "IdentityUnavailable"
    | "InvalidMint"
    | "WrongMint"
    | "BadInvite"
    | "RoomFull"
    | "Expired"
    | "Cancelled"
    | "AlreadyReserved"
    | "SeatChanged"
    | "RoomMissing"
    | "RoomsClosed"
    | "PackUnavailable"
    | "BadProof"
    | "RoomChanged"
    | "ResultPending"
    | "NotYourRoom"
    | "RoomFunded"
    | "HostPaying"
    | "Paying";
};
export type RoomError = NonNullable<RoomResult["error"]>;
/** `test`: this reservation is a check of the site, kept out of the real numbers. */
export type Reserve = {
  mint: string;
  code: string;
  hash: string;
  test?: true;
  /** The game to start or be matched in; a Mystery Pack Room when absent. A link or a rematch keeps its room's own. */
  mode?: "battle";
} & (
  | { kind: "public" | "private" }
  | { kind: "again"; again: string }
  | { kind: "invite"; id: string; secret: string }
);
export type Leave = { id: string; mint: string };
/** Why an Entry was not taken. Nothing was charged. */
export type EntryError =
  | "RoomMissing"
  | "NotReserved"
  | "NotYourRoom"
  | "WaitingForHost"
  | "EntryClosed"
  | "EntrySent"
  | "EntryChanged"
  | "EntryTooLate"
  | "SeatChanged"
  | "EntriesClosed"
  | "NotEnoughUsdc"
  | "WouldFail"
  | "PoolCannotBackRoom";
export type PlayCard = {
  address: string;
  name?: string;
  image?: string;
  rarity?: string;
  /** The insured value the Vault stated. */
  cents?: number;
};
export type PlayPack = {
  state: "unpaid" | "paid" | "opened" | "held" | "delivered" | "compensated" | "returned";
  /** The Seat the Assignment gave this Pack to. */
  seat?: 0 | 1;
  card?: PlayCard;
  /** The Vault's reference for this Pack's order. */
  order?: string;
  /** Until when the Card can still be delivered. After it the Player is paid the Pack's price. */
  limit?: number;
};
/** How a Pack Battle ended. Present only once the network holds it: a screen never works out a winner itself. */
export type BattleEnd = {
  /** The Seat that takes both Cards. On a `tie`, and when there was no Battle (`none`), each keeps their own. */
  winner: 0 | 1 | "tie" | "none";
  /** The Vault's signed value of each Seat's Card, in USDC base units. Null when none came in time. */
  values: [string | null, string | null];
};
/** A room from its first Entry on: the same for both Players, read from the chain and the server's record. */
export type Play = {
  /** The room's account on chain. */
  room: string;
  /** The account that proves which Pack went to which Seat. */
  proof?: string;
  stage: "entry" | "joining" | "paying" | "assigning" | "opening" | "finished" | "refunding" | "refunded";
  entries: ["due" | "sent" | "paid", "due" | "sent" | "paid"];
  /** Until when the second Player can still pay their Entry. */
  cutoff?: number;
  /** The first Player has asked for their Entry back. */
  leaving?: boolean;
  packs: [PlayPack, PlayPack];
  battle?: BattleEnd;
  receipts: { what: string; signature: string }[];
};
export type Mode = Terms["mode"];
export const gameName: Record<Mode, string> = { room: "Mystery Pack Rooms", battle: "Pack Battle" };
/** The game an address names. A room's own terms win once they are read. */
export const modeAt = (query: string | string[] | null | undefined): Mode =>
  query === "battle" ? "battle" : "room";
