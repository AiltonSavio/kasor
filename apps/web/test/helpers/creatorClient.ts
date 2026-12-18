import { sign } from "node:crypto";
import { address as solanaAddress } from "@solana/kit";
import { vi } from "vitest";
import { newDataClient } from "@/lib/data/client";
import type { Rpc } from "@/server/tokenVerdicts";
import { address, ben, fixture } from "./tokenCreator";

/** Ben's wallet in a browser whose requests reach the creator page server in memory (mainnet when given an RPC). */
export function setup(rpc?: Rpc) {
  const server = rpc ? fixture(false, rpc) : fixture();
  const data = new Map();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
  };
  vi.stubGlobal("window", { location: { origin: "https://kasor.test" }, dispatchEvent: vi.fn() });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: RequestInit) =>
      init.body
        ? server.post(JSON.parse(String(init.body)))
        : server.service.handle(new Request(`https://kasor.test${_url}`)),
    ),
  );
  const wallet = {
    address: solanaAddress(address(ben)),
    name: "Ben",
    signTransaction: async (b: Uint8Array) => b,
    signMessage: vi.fn(async (b: Uint8Array) => new Uint8Array(sign(null, b, ben.privateKey))),
  };
  return { wallet, server, client: newDataClient() };
}
