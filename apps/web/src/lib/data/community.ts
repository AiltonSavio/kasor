import { toBase64 } from "../base64";
import { NETWORK } from "../config";
import { pageApi, type Source } from "../tokenPack/community";
import type { AppWallet } from "../wallet/types";

async function request<T>(input: unknown): Promise<T> {
  const response = await fetch(pageApi, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Could not load this page.");
  return data;
}
export const countVisit = (visit: string, source: Source) => request({ visit, source });

export async function signedAction<T>(
  wallet: AppWallet,
  input: { action: string; id?: string; [key: string]: unknown },
): Promise<T> {
  if (!wallet.signMessage) throw new Error("Connect a wallet that can sign messages.");
  const payload = JSON.stringify(input);
  const ask = { wallet: wallet.address, payload };
  const { message } = await request<{ message: string }>(ask);
  const encoder = new TextEncoder();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(payload)));
  const hex = Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("");
  const lines = message.split("\n");
  if (
    lines.length !== 9 ||
    lines[0] !== "Kasor Token Pack" ||
    lines[1] !== window.location.origin ||
    lines[2] !== NETWORK ||
    lines[3] !== wallet.address ||
    lines[4] !== input.action ||
    lines[5] !== (input.id ?? "new") ||
    lines[6] !== hex
  )
    throw new Error("The request changed. Try again.");
  const signature = toBase64(await wallet.signMessage(encoder.encode(message)));
  return request<T>({ ...ask, message, signature });
}
