import type { ComponentProps } from "react";
import type { RoomPanel } from "@/components/tokens/RoomLobby";
import type { Play, Room, Terms } from "@/lib/games/rooms";
import { checkoutBonk } from "../screens/[name]/fixtureReads";

const signature = (n: number) => `${n}`.repeat(88);
const picture = "/dev/games/one-piece-1.webp";
/** The rooms whose first Player paid and waits. "invited" and "again-offered" are what the second one sees. */
const alone = ["waiting-private", "waiting-public", "invited", "again-offered", "again-waiting"];
/** Ana's room with Ben once both Seats are taken, moment by moment. Ana is Seat 0 and gets the $50 Pack. */
function playFixture(state: string, now: number): Play | undefined {
  const bought = [
    { what: "open", signature: signature(1) },
    { what: "join", signature: signature(2) },
    { what: "pay0", signature: signature(3) },
    { what: "pay1", signature: signature(4) },
  ];
  const card = (cents: number, name: string) => ({
    address: "11111111111111111111111111111111",
    name,
    image: picture,
    cents,
  });
  const base: Play = {
    room: "RoomDev1111111111111111111111111111111111111",
    stage: "entry",
    entries: ["due", "due"],
    packs: [{ state: "unpaid" }, { state: "unpaid" }],
    receipts: [],
  };
  const waiting: Play = {
    ...base,
    stage: "joining",
    entries: ["paid", "due"],
    cutoff: now + 24 * 60_000,
    receipts: bought.slice(0, 1),
  };
  const proof = "ProofDev111111111111111111111111111111111111";
  const plays: Record<string, Play> = {
    "pay-sent": { ...base, entries: ["sent", "due"] },
    ...Object.fromEntries(alone.map((name) => [name, waiting])),
    "pay-leaving": { ...waiting, leaving: true },
    "play-buying": { ...base, stage: "paying", entries: ["paid", "paid"], receipts: bought.slice(0, 2) },
    "play-assigning": {
      ...base,
      proof,
      stage: "assigning",
      entries: ["paid", "paid"],
      packs: [
        { state: "paid", order: "cc-1" },
        { state: "paid", order: "cc-2" },
      ],
      receipts: bought,
    },
    "play-opening": {
      ...base,
      proof,
      stage: "opening",
      entries: ["paid", "paid"],
      packs: [
        {
          state: "opened",
          seat: 1,
          order: "cc-1",
          limit: now + 130 * 60_000,
          card: card(2480, "Nami OP01-016"),
        },
        { state: "paid", seat: 0, order: "cc-2", limit: now + 130 * 60_000 },
      ],
      receipts: bought,
    },
    "play-finished": {
      ...base,
      proof,
      stage: "finished",
      entries: ["paid", "paid"],
      packs: [
        { state: "delivered", seat: 1, order: "cc-1", card: card(2480, "Nami OP01-016") },
        { state: "delivered", seat: 0, order: "cc-2", card: card(6120, "Roronoa Zoro OP01-025") },
      ],
      receipts: [
        ...bought,
        { what: "deliver0", signature: signature(5) },
        { what: "deliver1", signature: signature(6) },
      ],
    },
    "play-paid-back": {
      ...base,
      proof,
      stage: "finished",
      entries: ["paid", "paid"],
      packs: [
        { state: "delivered", seat: 1, order: "cc-1", card: card(2480, "Nami OP01-016") },
        { state: "compensated", seat: 0, order: "cc-2" },
      ],
      receipts: [...bought, { what: "owed0", signature: signature(7) }],
    },
    "play-given-up": {
      ...base,
      proof,
      stage: "finished",
      entries: ["paid", "paid"],
      packs: [
        { state: "delivered", seat: 1, order: "cc-1", card: card(2480, "Nami OP01-016") },
        { state: "returned", seat: 0, order: "cc-2", card: card(6120, "Roronoa Zoro OP01-025") },
      ],
      receipts: [...bought, { what: "owed0", signature: signature(7) }],
    },
    "play-refunded": {
      ...base,
      stage: "refunded",
      entries: ["paid", "due"],
      receipts: [bought[0], { what: "expire", signature: signature(8) }],
    },
  };
  return plays[state];
}
const states = [
  ...alone,
  "pay-sent",
  "pay-leaving",
  "play-buying",
  "play-assigning",
  "play-opening",
  "play-finished",
  "play-paid-back",
  "play-given-up",
  "play-refunded",
  "choosing",
  "expired",
  "cancelled",
  "link-full",
  "terms-changed",
  "again",
  "finished",
];
export function roomFixture(state: string): ComponentProps<typeof RoomPanel> | undefined {
  if (!states.includes(state)) return;
  const mint = checkoutBonk.mint,
    wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
  const code = "eionepiece_25";
  const terms: Terms = {
    mode: "room",
    network: "devnet",
    version: 1,
    hash: "a".repeat(64),
    entry: "37500000",
    packs: [
      { code, name: "One Piece Calm Sea", price: "25000000" },
      { code: "eionepiece_50", name: "One Piece Trade Wind", price: "50000000" },
    ],
  };
  const wallet = "Ana11111111111111111111111111111111111111111";
  const base = {
    mint,
    code,
    wallet,
    identities: { [mint]: checkoutBonk, [wif]: { symbol: "WIF", image: "/dev/token-logos/wif.png" } },
  };
  if (state === "choosing" || state === "terms-changed")
    return {
      ...base,
      result: { paying: true, terms, error: state === "choosing" ? undefined : "TermsChanged" },
    };
  const full = state === "link-full",
    played = state.startsWith("play-"),
    guest = state === "invited" || state === "again-offered",
    both = played || full;
  const rival = { player: "Wil11111111111111111111111111111111111111111", mint: wif };
  const again = { id: "c".repeat(64), entry: "37500000", you: { player: wallet, mint }, rival };
  if (state === "again")
    return { ...base, result: { paying: true, terms: { ...terms, entry: "42500000" }, again } };
  const room: Room = {
    mint,
    code,
    terms,
    id: "b".repeat(64),
    cutoff: Date.UTC(2026, 11, 21, 18, 30),
    kind: state === "waiting-public" || played ? "public" : "private",
    state: both
      ? "reserved"
      : state === "expired" || state === "cancelled" || state === "finished"
        ? state
        : "waiting",
    seats: state === "cancelled" ? [] : [{ player: wallet, mint }],
    mine: full || guest || ["expired", "cancelled", "finished"].includes(state) ? undefined : { index: 0 },
  };
  // The invitation is for BONK, whoever sent it.
  if (guest) room.seats = [state === "invited" ? { ...rival, mint } : rival];
  if (state === "finished") room.seats.push(rival);
  if (both) room.seats.push({ ...rival, mint: full ? mint : wif });
  return {
    ...base,
    fixedNow: room.cutoff - 540000,
    wallet: full ? undefined : wallet,
    result: {
      room,
      ...(state.startsWith("again") ? { again } : {}),
      paying: true,
      play: playFixture(state, room.cutoff - 540000),
    },
    invite: !state.startsWith("again") && room.kind === "private",
  };
}
