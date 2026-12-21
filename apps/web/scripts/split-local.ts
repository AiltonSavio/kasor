import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { createKeyPairSignerFromBytes, createKeyPairSignerFromPrivateKeyBytes } from "@solana/kit";
import type { Published } from "../src/lib/tokenPack/community";

export function required(name: string) {
  const value = process.env[name];
  if (!value) throw Error(`${name} is required`);
  return value;
}
export function localBase() {
  const base = required("BASE_URL");
  if (!/^http:\/\/localhost:[1-9]\d{0,4}$/.test(base) || Number(base.split(":")[2]) > 65535)
    throw Error("BASE_URL must be http://localhost:<port> with no trailing slash");
  return base;
}
export async function localSigner(name: string) {
  const file = required(name);
  try {
    const key = Uint8Array.from(JSON.parse(readFileSync(file, "utf8")));
    return await (key.length === 32
      ? createKeyPairSignerFromPrivateKeyBytes(key)
      : createKeyPairSignerFromBytes(key));
  } catch {
    throw Error(`Check ${name}: expected a readable Solana key file`);
  }
}
export async function localJson<T>(path: string, body?: unknown, status = 200): Promise<T> {
  const base = localBase();
  const request = () =>
    fetch(base + path, {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(60000),
      ...(body !== undefined && {
        method: "POST",
        headers: { "content-type": "application/json", origin: base },
        body: JSON.stringify(body),
      }),
    }).catch(() => {
      throw Error(`Cannot reach ${base}${path}. Check the local server.`);
    });
  let response = await request();
  // A cold catalogue builds after the first read. A fresh Split may lag the confirmed opening.
  for (
    let retry = 0;
    retry < 8 &&
    body === undefined &&
    ((path === "/api/packs" && response.status === 503) ||
      (path.startsWith("/api/split/") && response.status === 404));
    retry++
  ) {
    await response.body?.cancel();
    await sleep(1500);
    response = await request();
  }
  const result = await response.json().catch(() => {
    throw Error(`${path} returned HTTP ${response.status} without JSON`);
  });
  if (response.status !== status)
    throw Error(
      `${path} expected HTTP ${status}, got ${response.status}: ${result?.error ?? result?.message ?? result?.reason ?? "unexpected reply"}`,
    );
  return result;
}
export const publicPage = (mint: string) => localJson<Published | null>(`/api/checkout/pages?mint=${mint}`);
export const splitOff =
  "Check PACK_SPLIT_PAGES, the page's Split setting and that the Split lane is running.";
export function failed(error: unknown) {
  console.error("FAILED", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
