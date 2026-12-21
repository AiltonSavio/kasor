import { generateKeyPairSigner, signBytes } from "@solana/kit";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/rooms/route";
import { toBase64 } from "@/lib/base64";
import home from "./fixtures/home/packs.json";

const config = vi.hoisted(() => ({ network: "devnet" }));
vi.mock("@/lib/config", async (original) => ({
  ...(await original<typeof import("@/lib/config")>()),
  get NETWORK() {
    return config.network;
  },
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
  const leave = await signed({ action: "leave-room", id: room.id, mint, seat: room.mine });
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
