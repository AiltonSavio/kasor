import type { SlotIndex } from "@kasor/sdk";
import { queryOptions } from "@tanstack/react-query";
import type { BattlePriceAnswer } from "@/server/rooms/battlePrice";
import { toBase64 } from "../base64";
import { NETWORK, RPC_URL } from "../config";
import { readBattle } from "../games/finishBattle";
import { keepInvite } from "../games/invites";
import type { ResultAnswer } from "../games/result";
import type { CardQuote } from "../games/roomCards";
import { roomRpc } from "../games/roomRpc";
import {
  type EntryError,
  isOn,
  type Mode,
  type Reserve,
  type Room,
  type RoomError,
  type RoomResult,
  type Terms,
} from "../games/rooms";
import { keepSaleSecret } from "../games/saleSecret";
import { firstOpening, firstVisit, isTestTraffic, markTestTraffic } from "../games/traffic";
import type { AppWallet } from "../wallet/types";
import { answering } from "../wallet/wait";
import { SHOWN_FOR, walletRead } from "./client";

async function request<T>(query?: URLSearchParams, body?: unknown, path = "/api/rooms"): Promise<T> {
  const response = await fetch(query ? `${path}?${query}` : path, {
    cache: "no-store",
    ...(body
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  if (!response.ok) throw new Error("Could not reach the room. Try again.");
  return response.json();
}
export const roomsOpenRead = () =>
  queryOptions({
    queryKey: ["rooms", NETWORK],
    queryFn: () => request<{ open: boolean; battles?: boolean }>(),
    staleTime: SHOWN_FOR.packs,
    refetchInterval: SHOWN_FOR.packs,
  });
/** One room, the wallet's room for a Pack, or what a Player of the finished room `again` is offered. */
export function roomRead(
  code: string,
  id: string | null,
  wallet?: string,
  again: string | null = null,
  mode: Mode = "room",
) {
  const q = new URLSearchParams(again ? { again } : id === null ? { pack: code } : { id });
  if (q.has("pack") && mode === "battle") q.set("mode", mode);
  if (wallet) q.set("wallet", wallet);
  return queryOptions({
    queryKey: wallet
      ? walletRead(wallet, "room", NETWORK, id, code, again, mode)
      : ["room", NETWORK, id, code, again, mode],
    queryFn: () => request<RoomResult>(q),
    staleTime: 0,
    refetchInterval: SHOWN_FOR.room,
  });
}

/** The games a wallet paid into: those still on, and those that ended in the last day. */
export const gamesOfRead = (wallet: string) =>
  queryOptions({
    queryKey: walletRead(wallet, "games", NETWORK),
    queryFn: async () =>
      (await request<{ rooms?: Room[] }>(new URLSearchParams({ playing: wallet }))).rooms ?? [],
    staleTime: 0,
    refetchInterval: ({ state: { data } }) => (data?.some(isOn) ? SHOWN_FOR.room : false),
  });

export function resultRead(id: string, wallet?: string) {
  const q = new URLSearchParams({ result: id });
  if (wallet) q.set("wallet", wallet);
  return queryOptions({
    queryKey: wallet ? walletRead(wallet, "result", NETWORK, id) : ["result", NETWORK, id],
    queryFn: () => request<ResultAnswer>(q),
    staleTime: 0,
    // Asked again until the room has finished and each Card's value is verified.
    refetchInterval: ({ state: { data } }) =>
      data?.error === "ResultPending" || data?.result?.pulls.some((p) => p.cents === null)
        ? SHOWN_FOR.room
        : false,
  });
}

/** A Pack Battle as the network holds it, for when Kasor's room server does not finish it. */
export const battleRead = (id: string) =>
  queryOptions({
    queryKey: ["battle", NETWORK, id],
    queryFn: async () => (await readBattle(roomRpc(RPC_URL), id)) ?? null,
    staleTime: 0,
    refetchInterval: SHOWN_FOR.battle,
  });
/** Opens a Battle Slot's Pack and brings its signed price. Nothing while there is none, or no answer. */
export async function battlePriceOf(room: string, index: SlotIndex): Promise<CardQuote | undefined> {
  const answer = await request<BattlePriceAnswer>(undefined, { room, index }, "/api/battle-price").catch(
    () => undefined,
  );
  if (!answer || !("quote" in answer)) return;
  return { ...answer.quote, price: BigInt(answer.quote.price) };
}

/** Counts are a side note to the page: one that does not arrive changes nothing the Player sees. */
const note = (event: object) =>
  void request(undefined, { ...event, ...(isTestTraffic() ? { test: true } : {}) }).catch(() => {});
export function noteVisit(mint: string) {
  markTestTraffic();
  if (firstVisit(mint)) note({ event: "games", mint });
}
export function noteOpening(id: string, secret: string, wallet?: string) {
  if (firstOpening(id, wallet)) note({ event: "invite", id, secret, wallet });
}

const entryPath = "/api/rooms/entry";
async function signedBy(wallet: AppWallet, transaction: string) {
  const bytes = Uint8Array.from(atob(transaction), (c) => c.charCodeAt(0));
  return toBase64(await answering(wallet).signTransaction(bytes));
}
export type SeatTaken = { id: string; secret?: string };
type NoSeat = { error: EntryError | RoomError; terms?: Terms };
/** Pays for a Seat and takes it, with one signature: nothing is held before it, and nothing is charged without it. */
export async function takeSeat(wallet: AppWallet, ask: Reserve): Promise<SeatTaken | NoSeat> {
  const start = isTestTraffic() ? { ...ask, test: true } : ask;
  const issued = await request<
    | { transaction: string; draft: string; id: string; secret?: string }
    | (NoSeat & { transaction?: undefined })
  >(undefined, { wallet: wallet.address, start }, entryPath);
  if (!issued.transaction) return issued;
  const { id, secret, draft, transaction } = issued;
  // Made while the wallet is open, so a signed payment is sent at once.
  const [signed, sale] = await Promise.all([signedBy(wallet, transaction), keepSaleSecret(id)]);
  // Kept before the payment is sent: a page that moves, reloads or closes from here on must not lose the link.
  if (secret) {
    keepInvite(id, secret);
    // The host may look at their own link later with no wallet connected: that is not an invitation opened.
    firstOpening(id);
  }
  const taken = { id, ...(secret ? { secret } : {}) };
  try {
    const answer = await request<{ signature?: string } | NoSeat>(
      undefined,
      { wallet: wallet.address, draft, signed, sale },
      entryPath,
    );
    return "error" in answer ? answer : taken;
  } catch (error) {
    // The answer was lost, not always the payment: the room says whether this wallet has its Seat.
    const { room } = await request<RoomResult>(new URLSearchParams({ id, wallet: wallet.address }));
    if (room?.mine) return taken;
    throw error;
  }
}

/** Takes this wallet's Entry back while nobody has joined. The wallet signs it itself. */
export async function takeEntryBack(
  wallet: AppWallet,
  id: string,
): Promise<{ signature?: string; error?: EntryError }> {
  const ask = { id, wallet: wallet.address, leave: true };
  const issued = await request<{ transaction?: string; error?: EntryError }>(undefined, ask, entryPath);
  if (issued.error) return issued;
  if (!issued.transaction) throw new Error("Paying is not open yet.");
  return request(undefined, { ...ask, signed: await signedBy(wallet, issued.transaction) }, entryPath);
}
