// Plays one funded Mystery Pack Room on devnet through a running server, as two Players' browsers do.
//   BASE_URL=http://localhost:<port> FUNDER_KEY_FILE=<throwaway key with devnet SOL> KEYS_DIR=<private folder> \
//     CONFIRM=send [PACK=eionepiece_25] [STOP=join] pnpm exec tsx scripts/room-app-devnet.ts
// The two Players' keys are made in KEYS_DIR once and used again. STOP=join ends after the first Entry is paid.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { findSlotUsdcAddress } from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  createKeyPairSignerFromPrivateKeyBytes,
  getAddressDecoder,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransaction,
  signBytes,
} from "@solana/kit";
import { NETWORKS } from "../src/lib/config";
import type { Play, RoomResult } from "../src/lib/games/rooms";
import { faucetAirdrop } from "../src/server/drip-chain";
import { roomAccounts, roomRpc, sendRoomTransaction, tokenBalance } from "../src/server/rooms/chain";
import { signerOf } from "../src/server/serverKey";

const usdcMint = address(NETWORKS.devnet.usdcMint);
const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const wif = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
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
  const { terms, paying } = await call<RoomResult>(`/api/rooms?pack=${code}`);
  if (!terms || !paying) throw new Error("This server takes no Entries");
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

  async function reserve(player: KeyPairSigner, mint: string) {
    const payload = JSON.stringify({
      action: "reserve-room",
      kind: "public",
      mint,
      code,
      hash: terms?.hash,
      test: true,
    });
    const ask = { wallet: player.address, payload };
    const { message, ...refused } = await call<RoomResult & { message?: string }>("/api/rooms", ask);
    if (!message) throw new Error(`Not reserved: ${JSON.stringify(refused)}`);
    if (message.split("\n")[6] !== createHash("sha256").update(payload).digest("hex"))
      throw new Error("The request changed");
    const signature = Buffer.from(
      await signBytes(player.keyPair.privateKey, new TextEncoder().encode(message)),
    ).toString("base64");
    return call<RoomResult>("/api/rooms", { ...ask, message, signature });
  }
  async function pay(player: KeyPairSigner, id: string) {
    const ask = { id, wallet: player.address };
    const issued = await call<{ transaction?: string; error?: string }>("/api/rooms/entry", ask);
    if (!issued.transaction) return issued.error ?? "no transaction";
    const tx = getTransactionDecoder().decode(Buffer.from(issued.transaction, "base64"));
    const signed = getBase64EncodedWireTransaction(await partiallySignTransaction([player.keyPair], tx));
    const sent = await call<{ signature?: string; error?: string }>("/api/rooms/entry", { ...ask, signed });
    if (sent.signature) console.log("entry", link("tx", sent.signature));
    return sent.error;
  }
  const mine = async (player: KeyPairSigner) =>
    (await call<RoomResult>(`/api/rooms?pack=${code}&wallet=${player.address}`)).room;
  let room = await mine(players[0]);
  if (!room) room = (await reserve(players[0], bonk)).room;
  if (!(await mine(players[1]))) room = (await reserve(players[1], wif)).room;
  if (!room) throw new Error("No room");
  const { id } = room;
  console.log("room", id, `${base}/tokens/${bonk}/games/room?pack=${code}&id=${id}`);
  let last = "";
  for (const end = Date.now() + 9 * 60_000; Date.now() < end; await pause(4_000)) {
    const read = await call<RoomResult>(`/api/rooms?id=${id}&wallet=${players[0].address}`);
    const play = read.play;
    const now = JSON.stringify([play?.stage, play?.entries, play?.packs.map((p) => p.state)]);
    if (now !== last) console.log(new Date().toISOString().slice(11, 19), now);
    last = now;
    const seat = read.room?.seats.findIndex((s) => s.player === players[0].address) ?? 0;
    const [first, second] = seat === 0 ? players : [players[1], players[0]];
    let refused: string | undefined;
    if (!play || (play.stage === "entry" && play.entries[0] === "due")) refused = await pay(first, id);
    else if (play.stage === "joining" && play.entries[1] === "due") {
      if (process.env.STOP === "join") return;
      refused = await pay(second, id);
    }
    if (refused) console.log("refused", refused);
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
      const owner = room?.seats[pack.seat].player;
      const [account] = await roomAccounts(rpc, [address(pack.card.address)]);
      const held = Buffer.from(account?.data[0] ?? "", "base64").subarray(1, 33);
      console.log(
        "card",
        pack.card.name,
        pack.card.cents,
        link("address", pack.card.address),
        held.length === 32 && getAddressDecoder().decode(held) === owner
          ? `held by ${owner}`
          : "check its holder",
      );
    }
    console.log("result", JSON.stringify(await call(`/api/rooms?result=${id}`)));
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
