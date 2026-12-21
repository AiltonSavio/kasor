import { queryOptions } from "@tanstack/react-query";
import { toBase64 } from "../base64";
import { NETWORK } from "../config";
import type { ResultAnswer } from "../games/result";
import type { EntryError, Leave, Reserve, RoomResult } from "../games/rooms";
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
    queryFn: () => request<{ open: boolean }>(),
    staleTime: SHOWN_FOR.packs,
    refetchInterval: SHOWN_FOR.packs,
  });
/** One room, the wallet's room for a Pack, or what a Player of the finished room `again` is offered. */
export function roomRead(code: string, id: string | null, wallet?: string, again: string | null = null) {
  const q = new URLSearchParams(again ? { again } : id === null ? { pack: code } : { id });
  if (wallet) q.set("wallet", wallet);
  return queryOptions({
    queryKey: wallet
      ? walletRead(wallet, "room", NETWORK, id, code, again)
      : ["room", NETWORK, id, code, again],
    queryFn: () => request<RoomResult>(q),
    staleTime: 0,
    refetchInterval: SHOWN_FOR.room,
  });
}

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

export async function roomAction(
  wallet: AppWallet,
  input: ({ action: "reserve-room" } & Reserve) | ({ action: "leave-room" } & Leave),
) {
  const sign = answering(wallet).signMessage;
  if (!sign) throw new Error("Connect a wallet that can sign messages.");
  const payload = JSON.stringify(
    input.action === "reserve-room" && isTestTraffic() ? { ...input, test: true } : input,
  );
  const ask = { wallet: wallet.address, payload };
  const challenge = await request<RoomResult & { message?: string }>(undefined, ask);
  if (challenge.error) return challenge;
  const { message } = challenge;
  if (!message) throw new Error("Rooms are not open yet.");
  const encoder = new TextEncoder();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(payload)));
  const hash = Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("");
  const lines = message.split("\n");
  const [id, binding, ...extra] = (lines[5] ?? "").split(":");
  const expected = "id" in input ? input.id : undefined;
  if (
    extra.length !== 0 ||
    !binding ||
    (input.action === "leave-room" ? !/^[a-f0-9]{64}$/.test(binding) : !/^\d+$/.test(binding)) ||
    lines.length !== 10 ||
    lines[0] !== "Kasor Token Pack v2" ||
    lines[1] !== window.location.origin ||
    lines[2] !== NETWORK ||
    lines[3] !== wallet.address ||
    lines[4] !== input.action ||
    (expected ? id !== expected : !/^[a-f0-9]{64}(\/[a-f0-9]{64})?$/.test(id)) ||
    lines[6] !== hash ||
    lines[7] !== input.mint
  )
    throw new Error("The request changed. Try again.");
  const signature = toBase64(await sign(encoder.encode(message)));
  return request<RoomResult>(undefined, { ...ask, message, signature });
}

/** Pays this wallet's Entry, or with `leave` takes it back while nobody has joined. The wallet signs the payment itself. */
export async function roomEntry(
  wallet: AppWallet,
  id: string,
  leave = false,
): Promise<{ signature?: string; error?: EntryError }> {
  const ask = { id, wallet: wallet.address, ...(leave ? { leave } : {}) };
  const path = "/api/rooms/entry";
  const issued = await request<{ transaction?: string; error?: EntryError }>(undefined, ask, path);
  if (issued.error) return issued;
  if (!issued.transaction) throw new Error("Paying is not open yet.");
  const transaction = Uint8Array.from(atob(issued.transaction), (c) => c.charCodeAt(0));
  const signed = toBase64(await answering(wallet).signTransaction(transaction));
  return request(undefined, { ...ask, signed }, path);
}
