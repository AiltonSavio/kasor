import type { Network } from "../config";

export type RoomPack = { code: string; name: string; price: string };
export type Terms = {
  network: Network;
  version: number;
  mode: "room";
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
export type Seat = { player: string; mint: string };
/** A finished room, as one of its two Players comes back to it. */
export type Again = { id: string; entry: string; you: Seat; rival: Seat };
export type RoomResult = {
  again?: Again;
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
    | "RoomFunded";
};
export type RoomError = NonNullable<RoomResult["error"]>;
/** `test`: this reservation is a check of the site, kept out of the real numbers. */
export type Reserve = { mint: string; code: string; hash: string; test?: true } & (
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
  | "PoolCannotBackRoom";
