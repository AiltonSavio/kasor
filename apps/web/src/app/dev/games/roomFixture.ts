import type { ComponentProps } from "react";
import type { RoomPanel } from "@/components/tokens/RoomLobby";
import type { Room, Terms } from "@/lib/games/rooms";
import { checkoutBonk } from "../screens/[name]/fixtureReads";

const states = [
  "choosing",
  "waiting-private",
  "waiting-public",
  "reserved",
  "expired",
  "cancelled",
  "link-full",
  "terms-changed",
  "again",
  "again-offered",
  "again-waiting",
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
    return { ...base, result: { terms, error: state === "choosing" ? undefined : "TermsChanged" } };
  const full = state === "link-full",
    both = state === "reserved" || full;
  const rival = { player: "Wil11111111111111111111111111111111111111111", mint: wif };
  const again = { id: "c".repeat(64), entry: "37500000", you: { player: wallet, mint }, rival };
  if (state === "again") return { ...base, result: { terms: { ...terms, entry: "42500000" }, again } };
  const room: Room = {
    mint,
    code,
    terms,
    id: "b".repeat(64),
    cutoff: Date.UTC(2026, 11, 21, 18, 30),
    kind: state === "waiting-public" || state === "reserved" ? "public" : "private",
    state: both
      ? "reserved"
      : state === "expired" || state === "cancelled" || state === "finished"
        ? state
        : "waiting",
    seats: state === "cancelled" ? [] : [{ player: wallet, mint }],
    mine:
      full || ["expired", "cancelled", "finished", "again-offered"].includes(state)
        ? undefined
        : { index: 0 },
  };
  if (state === "again-offered") room.seats = [rival];
  if (state === "finished") room.seats.push(rival);
  if (both)
    room.seats.push({ player: "Wil11111111111111111111111111111111111111111", mint: full ? mint : wif });
  return {
    ...base,
    fixedNow: room.cutoff - 540000,
    wallet: full ? undefined : wallet,
    result: state.startsWith("again") ? { room, again } : { room },
    invite: !state.startsWith("again") && room.kind === "private",
  };
}
