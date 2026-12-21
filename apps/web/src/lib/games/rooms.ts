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
  state: "waiting" | "reserved" | "expired" | "cancelled";
  code: string;
  mint: string;
  terms: Terms;
  cutoff: number;
  seats: { player: string; mint: string }[];
  mine?: { index: number };
};
export type RoomResult = {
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
    | "RoomChanged";
};
export type Reserve = { mint: string; code: string; hash: string } & (
  | { kind: "public" | "private" }
  | { kind: "invite"; id: string; secret: string }
);
export type Leave = { id: string; mint: string };
