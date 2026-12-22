// Plays one private funded room on devnet through a running server, as two Players' browsers do: a Mystery Pack Room, or a
// Pack Battle with MODE=battle.
//   BASE_URL=http://localhost:<port> FUNDER_KEY_FILE=<throwaway key with devnet SOL> KEYS_DIR=<private folder> \
//     DEVNET_RPC_URL=<an RPC that answers getAsset> CONFIRM=send [MODE=battle] [PACK=eionepiece_25] [STOP=join] \
//     pnpm exec tsx scripts/room-app-devnet.ts
// The two Players' keys are made in KEYS_DIR once and used again. STOP=join ends after the first Entry is paid. Run again to
// go on with a room that is not finished.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { findSlotUsdcAddress } from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  createKeyPairSignerFromPrivateKeyBytes,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransaction,
} from "@solana/kit";
import { NETWORKS } from "../src/lib/config";
import type { Play, Reserve, RoomResult } from "../src/lib/games/rooms";
import { faucetAirdrop } from "../src/server/drip-chain";
import { roomAccounts, roomRpc, sendRoomTransaction, tokenBalance } from "../src/server/rooms/chain";
import { signerOf } from "../src/server/serverKey";

const usdcMint = address(NETWORKS.devnet.usdcMint);
const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const link = (kind: string, id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
function transferSol(from: KeyPairSigner, to: Address, lamports: number): Instruction {
  const data = Buffer.alloc(12);
  data.writeUInt32LE(2);
  data.writeBigUInt64LE(BigInt(lamports), 4);
  return {
    programAddress: address("11111111111111111111111111111111"),
    data: new Uint8Array(data),
    accounts: [
      { address: from.address, role: AccountRole.WRITABLE_SIGNER, signer: from } as never,
      { address: to, role: AccountRole.WRITABLE },
    ],
  };
}
function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
}

async function main() {
  const base = required("BASE_URL").replace(/\/$/, "");
  const dir = required("KEYS_DIR");
  if (process.env.CONFIRM !== "send") throw new Error("Set CONFIRM=send to spend devnet SOL and test USDC");
  const rpc = roomRpc(process.env.DEVNET_RPC_URL ?? "https://api.devnet.solana.com");
  if ((await rpc("getGenesisHash", [])) !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG")
    throw new Error("Not devnet");
  const funder = await signerOf({ kind: "file", path: required("FUNDER_KEY_FILE") });
  const code = process.env.PACK ?? "eionepiece_25";
  const players = await Promise.all(
    ["ana", "ben"].map(async (name) => {
      const file = join(dir, `${name}.secret`);
      if (!existsSync(file))
        writeFileSync(file, Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"), {
          mode: 0o600,
          flag: "wx",
        });
      return createKeyPairSignerFromPrivateKeyBytes(
        new Uint8Array(Buffer.from(readFileSync(file, "utf8"), "hex")),
      );
    }),
  );
  const call = async <T>(path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${base}${path}`, {
      signal: AbortSignal.timeout(60_000),
      ...(body
        ? {
            method: "POST",
            headers: { "content-type": "application/json", origin: base },
            body: JSON.stringify(body),
          }
        : {}),
    });
    if (!res.ok) throw new Error(`${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.json() as Promise<T>;
  };
  const battle = process.env.MODE === "battle";
  const game = `pack=${code}${battle ? "&mode=battle" : ""}`;
  const mode = battle ? { mode: "battle" as const } : {};
  const { terms, paying, error } = await call<RoomResult>(`/api/rooms?${game}`);
  if (!terms || !paying) throw new Error(`This server takes no Entries: ${error}`);
  const entry = BigInt(terms.entry);
  async function money(player: Address) {
    const [wallet, usdc] = await roomAccounts(rpc, [player, await findSlotUsdcAddress(player, usdcMint)]);
    return { sol: wallet?.lamports ?? 0, usdc: tokenBalance(usdc, usdcMint) };
  }
  for (const player of players) {
    const { sol, usdc } = await money(player.address);
    const instructions: Instruction[] = [];
    if (sol < 5_000_000) instructions.push(transferSol(funder, player.address, 10_000_000 - sol));
    if (usdc < entry)
      instructions.push(await faucetAirdrop(funder, player.address, (entry - usdc) / 1_000_000n + 1n));
    if (instructions.length)
      console.log("funded", link("tx", await sendRoomTransaction(rpc, funder, instructions)));
  }
  const before = await Promise.all(players.map((p) => money(p.address)));

  /** One press: the payment that takes a Seat, signed by its Player and sent. */
  async function press(player: KeyPairSigner, ask: Reserve) {
    const wallet = player.address;
    type Started = { transaction?: string; draft?: string; id?: string; secret?: string; error?: string };
    const started = await call<Started>("/api/rooms/entry", { wallet, start: ask });
    if (!started.transaction)
      return { error: started.error ?? "no transaction", id: undefined, secret: undefined };
    const tx = getTransactionDecoder().decode(Buffer.from(started.transaction, "base64"));
    const signed = getBase64EncodedWireTransaction(await partiallySignTransaction([player.keyPair], tx));
    const { draft, secret } = started;
    const sent = await call<{ signature?: string; id?: string; error?: string }>("/api/rooms/entry", {
      wallet,
      draft,
      signed,
    });
    if (sent.signature) console.log("entry", link("tx", sent.signature));
    return { id: sent.id, error: sent.error, secret };
  }
  const invite = join(dir, battle ? "battle-invite" : "room-invite");
  const ask = { code, hash: terms.hash, test: true as const, ...mode };
  const mine = (await call<RoomResult>(`/api/rooms?${game}&wallet=${players[0].address}`)).room;
  if (!mine) {
    const opened = await press(players[0], { ...ask, kind: "private", mint: bonk });
    if (!opened.id || !opened.secret) throw new Error(`Not opened: ${opened.error}`);
    writeFileSync(invite, `${opened.id} ${opened.secret}`, { mode: 0o600 });
  }
  const [id, secret] = readFileSync(invite, "utf8").split(" ");
  if (mine && mine.id !== id) throw new Error("The first Player's room was not made here");
  console.log("room", id, `${base}/tokens/${bonk}/games/room?${game}&id=${id}`);
  let last = "";
  for (const end = Date.now() + 9 * 60_000; Date.now() < end; await pause(4_000)) {
    const read = await call<RoomResult>(`/api/rooms?id=${id}&wallet=${players[0].address}`);
    const play = read.play;
    const now = JSON.stringify([play?.stage, play?.entries, play?.packs.map((p) => p.state), play?.battle]);
    if (now !== last) console.log(new Date().toISOString().slice(11, 19), now);
    last = now;
    let refused: string | undefined;
    if (play?.stage === "joining" && play.entries[0] === "paid" && play.entries[1] === "due") {
      if (process.env.STOP === "join") return;
      refused = (await press(players[1], { ...ask, kind: "invite", mint: bonk, id, secret })).error;
    }
    if (refused && refused !== "WaitingForHost") throw new Error(`Not joined: ${refused}`);
    if (play?.stage !== "finished" && play?.stage !== "refunded") continue;
    await report(play, id);
    const after = await Promise.all(players.map((p) => money(p.address)));
    console.log("test USDC spent", after.map((m, i) => Number(before[i].usdc - m.usdc) / 1e6).join(" and "));
    return;
  }
  throw new Error("Not finished in nine minutes. Run again to go on with the same room.");

  async function report(play: Play, id: string) {
    console.log("room account", link("address", play.room));
    if (play.proof) console.log("proof", link("address", play.proof));
    for (const { what, signature } of play.receipts) console.log(what, link("tx", signature));
    const { room } = await call<RoomResult>(`/api/rooms?id=${id}`);
    for (const pack of play.packs) {
      if (!pack.card || pack.seat === undefined) continue;
      const winner = play.battle?.winner;
      const owner = room?.seats[winner === 0 || winner === 1 ? winner : pack.seat].player;
      const asset = (await rpc("getAsset", { id: pack.card.address })) as { ownership?: { owner?: string } };
      const holder = asset.ownership?.owner;
      const { name, cents, address: card } = pack.card;
      console.log(
        "card",
        name,
        cents,
        link("address", card),
        `held by ${holder}`,
        holder === owner ? "OK" : "WRONG",
      );
    }
    console.log("result", JSON.stringify(await call(`/api/rooms?result=${id}`)));
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
