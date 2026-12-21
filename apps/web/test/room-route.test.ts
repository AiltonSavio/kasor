import { generateKeyPairSigner, signBytes } from "@solana/kit";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/rooms/route";
import { toBase64 } from "@/lib/base64";
import { CoinGeckoNoPrice } from "@/server/coingecko";
import home from "./fixtures/home/packs.json";

const config = vi.hoisted(() => ({ network: "devnet" }));
vi.mock("@/lib/config", async (original) => ({
  ...(await original<typeof import("@/lib/config")>()),
  get NETWORK() {
    return config.network;
  },
}));
const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
vi.mock("@/server/tokenPack/runtime", () => ({
  tokenCoinGecko: () => ({
    async market(mint: string) {
      if (mint === "1".repeat(32)) return undefined;
      if (mint === wif) throw new CoinGeckoNoPrice({ symbol: "WIF" });
      return { market: { symbol: "BONK", decimals: 5, priceUsd: 0.00001 }, readAt: Date.now() };
    },
  }),
}));
vi.mock("@/server/packCatalogue", () => ({ catalogueToSellFrom: async () => ({ ...home, at: Date.now() }) }));
const url = "https://kasor.test/api/rooms";
const get = (query = "") => GET(new Request(url + query));
const post = (data: unknown) => POST(new Request(url, { method: "POST", body: JSON.stringify(data) }));
afterEach(() => {
  vi.unstubAllEnvs();
  config.network = "devnet";
});
it("mainnet answers 404 for reads and writes even with a setting", async () => {
  config.network = "mainnet";
  vi.stubEnv("ROOMS_DB_FILE", ":memory:");
  expect((await get()).status).toBe(404);
  expect((await post({})).status).toBe(404);
});
it("no setting keeps the Games card and actions closed", async () => {
  vi.stubEnv("ROOMS_DB_FILE", "");
  for (const r of [await get(), await post({})])
    expect(await r.json()).toMatchObject({ open: false, error: "RoomsClosed" });
});
it("refuses bad proof, proof for another wallet, altered mint and replay before allowing signed leave", async () => {
  vi.stubEnv("ROOMS_DB_FILE", ":memory:");
  vi.stubEnv("TOKEN_PACK_ORIGIN", "https://kasor.test");
  const ana = await generateKeyPairSigner(),
    ben = await generateKeyPairSigner();
  const code = "eionepiece_25",
    mint = ben.address;
  const { terms } = await (await get(`?pack=${code}`)).json();
  const signed = async (input: unknown) => {
    const payload = JSON.stringify(input);
    const wallet = ana.address;
    const { message } = await (await post({ wallet, payload })).json();
    const signature = toBase64(await signBytes(ana.keyPair.privateKey, new TextEncoder().encode(message)));
    return { message, signature, wallet, payload };
  };
  const data = await signed({ action: "reserve-room", kind: "private", code, mint, hash: terms.hash });
  for (const change of [
    { signature: "bad" },
    { wallet: ben.address },
    { payload: data.payload.replace(mint, ana.address) },
  ]) {
    const res = await post({ ...data, ...change });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "BadProof" });
  }
  const { room, secret } = await (await post(data)).json();
  expect(room.mine).toBeTruthy();
  expect(secret).toBeTruthy();
  expect(await (await post(data)).json()).toEqual({ error: "BadProof" });
  expect(await (await get(`?id=${room.id}`)).text()).not.toContain(secret);
  const invalid = await post({
    wallet: ben.address,
    payload: JSON.stringify({
      action: "reserve-room",
      kind: "invite",
      id: room.id,
      secret: "0".repeat(32),
      mint,
      code,
      hash: terms.hash,
    }),
  });
  expect(await invalid.json()).toEqual({ error: "BadInvite" });
  const leave = await signed({ action: "leave-room", id: room.id, mint });
  expect((await (await post(leave)).json()).room.state).toBe("cancelled");
});
it("two public signatures made against an empty queue pair up, then two racing for the last seat get distinct rooms", async () => {
  vi.stubEnv("ROOMS_DB_FILE", ":memory:");
  vi.stubEnv("TOKEN_PACK_ORIGIN", "https://kasor.test");
  const code = "eionepiece_25";
  const { terms } = await (await get(`?pack=${code}`)).json();
  const sign = async () => {
    const player = await generateKeyPairSigner();
    const payload = JSON.stringify({
      action: "reserve-room",
      kind: "public",
      code,
      mint: player.address,
      hash: terms.hash,
    });
    const wallet = player.address;
    const { message } = await (await post({ wallet, payload })).json();
    const signature = toBase64(await signBytes(player.keyPair.privateKey, new TextEncoder().encode(message)));
    return async () => (await post({ wallet, payload, message, signature })).json();
  };
  const [ana, ben] = await Promise.all([sign(), sign()]);
  const first = await ana(),
    second = await ben();
  expect(second.room?.id).toBe(first.room.id);
  expect(second.room.state).toBe("reserved");
  const waiting = await (await sign())();
  const [a, b] = await Promise.all([sign(), sign()]);
  expect((await a()).room.id).toBe(waiting.room.id);
  const fallback = await b();
  expect(fallback.room.id).not.toBe(waiting.room.id);
  expect(fallback.room.state).toBe("waiting");
});

it.each(["public", "private", "invite"])("refuses a delayed %s signature after leave", async (kind) => {
  vi.stubEnv("ROOMS_DB_FILE", ":memory:");
  const code = "eionepiece_100",
    mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const { terms } = await (await get(`?pack=${code}`)).json();
  const ana = await generateKeyPairSigner();
  const sign = async (input: unknown, player = ana) => {
    const payload = JSON.stringify(input),
      wallet = player.address;
    const { message } = await (await post({ wallet, payload })).json();
    const signature = toBase64(await signBytes(player.keyPair.privateKey, new TextEncoder().encode(message)));
    return async () => (await post({ wallet, payload, message, signature })).json();
  };
  const input = { action: "reserve-room", code, mint, kind, hash: terms.hash };
  if (kind === "invite") {
    const host = await (await sign({ ...input, kind: "private" }, await generateKeyPairSigner()))();
    Object.assign(input, { id: host.room.id, secret: host.secret });
  }
  const first = await sign(input),
    late = await sign(input);
  const { room } = await first();
  const leave = { action: "leave-room", mint, id: room.id };
  const stale = await sign(leave);
  expect((await (await sign(leave))()).room.mine).toBeUndefined();
  expect((await late()).error).toBe("StaleReservation");
  expect((await (await sign(input))()).room.mine).toEqual({ index: kind === "invite" ? 1 : 0 });
  expect((await stale()).error).toBe("SeatChanged");
});
it("limits unsigned reads per visitor", async () => {
  vi.stubEnv("ROOMS_DB_FILE", ":memory:");
  const read = (ip: string) => GET(new Request(url, { headers: { "x-real-ip": ip } }));
  for (let n = 0; n < 120; n++) expect((await read("a")).status).toBe(200);
  expect(await (await read("a")).json()).toEqual({ error: "TooManyRequests" });
  expect((await read("b")).status).toBe(200);
});
it("rejects an arbitrary queue hash before issuing a challenge", async () => {
  vi.stubEnv("ROOMS_DB_FILE", ":memory:");
  const { address: wallet } = await generateKeyPairSigner();
  const payload = JSON.stringify({
    action: "reserve-room",
    kind: "public",
    code: "eionepiece_25",
    mint: wallet,
    hash: "0".repeat(64),
  });
  expect((await (await post({ wallet, payload })).json()).error).toBe("TermsChanged");
});
it.each([
  ["priced token", bonk, true],
  ["non-token", "1".repeat(32), false],
  ["listed token without a price", wif, true],
] as const)("checks the token-page identity before seating a %s", async (_, mint, accepted) => {
  vi.stubEnv("ROOMS_DB_FILE", ":memory:");
  const code = "eionepiece_25";
  const { terms } = await (await get(`?pack=${code}`)).json();
  const player = await generateKeyPairSigner();
  const ask = {
    wallet: player.address,
    payload: JSON.stringify({ action: "reserve-room", kind: "private", code, mint, hash: terms.hash }),
  };
  const { message } = await (await post(ask)).json();
  const signature = toBase64(await signBytes(player.keyPair.privateKey, new TextEncoder().encode(message)));
  const result = await (await post({ ...ask, message, signature })).json();
  if (accepted) expect(result).toMatchObject({ room: { seats: [{ player: player.address, mint }] } });
  else expect(result).toEqual({ error: "NotToken" });
});
