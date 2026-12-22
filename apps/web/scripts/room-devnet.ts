import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import * as sdk from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  createKeyPairSignerFromPrivateKeyBytes,
  createNoopSigner,
  type Instruction,
  isAddress,
  type TransactionSigner,
} from "@solana/kit";
import { NETWORKS } from "../src/lib/config";
import { faucetAirdrop } from "../src/server/drip-chain";
import {
  type Attempt,
  type RoomRpc,
  readPool,
  roomAccounts,
  roomAddresses,
  roomChain,
  roomRpc,
  sendRoomTransaction,
  tokenBalance,
} from "../src/server/rooms/chain";
import {
  createRoomRunner,
  type Receipt,
  type RoomRunnerDeps,
  type Snapshot,
} from "../src/server/rooms/runner";
import { atomicJson, roomStore } from "../src/server/rooms/store";
import { roomVault } from "../src/server/rooms/vault";
import { signerOf } from "../src/server/serverKey";
import { vaultApi } from "../src/server/vaultApi";

const genesis = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const mint = address(NETWORKS.devnet.usdcMint);
const community = address("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const unit = 1000000n;
type Mode = "deliver" | "compensate-one";
export function devnetVault(
  mode: Mode,
  snapshot: () => Snapshot,
  fetchFn: typeof fetch,
  onOpened: (memo: string, receipt: Receipt) => void,
): RoomRunnerDeps["vault"] {
  const vault = roomVault(
    vaultApi({
      network: "devnet",
      api: NETWORKS.devnet.ccApi,
      partnerKey: async () => undefined,
      fetchFn,
    }),
  );
  const withheld = (memo: string) =>
    mode === "compensate-one" && memo === snapshot().room?.slots[1].memo.split(":")[0];
  return {
    ...vault,
    // This script plays Mystery Pack Rooms, which need no price.
    signedPrice: async () => undefined,
    async openingStatus(memo) {
      return withheld(memo) ? "absent" : vault.openingStatus(memo);
    },
    async openPack(memo) {
      if (withheld(memo)) {
        throw Object.assign(new Error("Only Slot 0 opens in compensate-one mode"), {
          name: "PackPaymentNotSeen",
        });
      }
      const receipt = await vault.openPack(memo);
      if (!receipt) throw Error("Missing Vault receipt");
      onOpened(memo, receipt);
      return receipt;
    },
  };
}

export function parsePacks(input: string) {
  const packs = input.split(",").map((item) => {
    const match = /^([^,:\s]+):(\d+)(?:\.(\d{1,6}))?$/.exec(item);
    if (!match || !/^[!-~]{1,32}$/.test(match[1])) throw Error("Invalid PACKS");
    const price = BigInt(match[2]) * unit + BigInt((match[3] ?? "").padEnd(6, "0"));
    if (price <= 0n || price > 500n * unit) throw Error("Invalid devnet price");
    return { code: match[1], price };
  });
  if (packs.length !== 2 || packs[0].code === packs[1].code) throw Error("Choose two different Packs");
  const total = packs[0].price + packs[1].price;
  if (total % 2n) throw Error("Entries cannot cover these Packs exactly");
  return { packs: packs as [sdk.RoomPack, sdk.RoomPack], entry: total / 2n };
}
export function progress(mode: Mode, [first, second]: sdk.SlotState[], unsettled: boolean) {
  if (mode === "compensate-one" && first === "Delivered" && second === "Paid" && !unsettled) return "wait";
  if (unsettled || ![first, second].every((s) => s === "Delivered" || s === "Compensated")) return "continue";
  return first === "Delivered" && second === (mode === "deliver" ? "Delivered" : "Compensated")
    ? "done"
    : "unexpected";
}
const json = (v: unknown) =>
  JSON.stringify(v, (_, x) =>
    typeof x === "bigint" ? String(x) : x instanceof Uint8Array ? Buffer.from(x).toString("hex") : x,
  );
type Run = {
  id: string;
  mode: Mode;
  packs: string;
  players: Address[];
  pending?: Attempt;
  events: unknown[];
  links: Record<string, string>;
};
const link = (kind: "tx" | "address", id: string) =>
  `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;
async function player(directory: string, i: number, existing: boolean) {
  const file = join(directory, `player-${i}.seed`);
  if (!existing && !existsSync(file)) writeFileSync(file, randomBytes(32), { flag: "wx", mode: 0o600 });
  return createKeyPairSignerFromPrivateKeyBytes(new Uint8Array(readFileSync(file)));
}
function transfer(funder: TransactionSigner, to: Address, amount: bigint): Instruction {
  const data = Buffer.alloc(12);
  data.writeUInt32LE(2);
  data.writeBigUInt64LE(amount, 4);
  return {
    programAddress: sdk.SYSTEM_PROGRAM_ADDRESS,
    accounts: [
      { address: funder.address, role: AccountRole.WRITABLE_SIGNER },
      { address: to, role: AccountRole.WRITABLE },
    ],
    data,
  };
}
export async function fundingInstructions(
  funder: TransactionSigner,
  to: Address,
  entry: bigint,
  balance: bigint,
  lamports: bigint,
) {
  const instructions: Instruction[] = [];
  const need = 10000000n - lamports;
  if (need > 0n) instructions.push(transfer(funder, to, need));
  const missing = entry - balance;
  if (missing > 0n) instructions.push(await faucetAirdrop(funder, to, (missing + unit - 1n) / unit));
  return instructions;
}
export async function main(
  env: Record<string, string | undefined>,
  rpc: RoomRpc = roomRpc(env.DEVNET_RPC_URL ?? NETWORKS.devnet.rpc),
) {
  if ((await rpc("getGenesisHash", [])) !== genesis) throw Error("Expected Solana devnet");
  const mode = env.MODE ?? "deliver";
  if (mode !== "deliver" && mode !== "compensate-one") throw Error("Invalid MODE");
  const send = env.CONFIRM === "send";
  const directory = resolve(env.WORK_DIR ?? join(homedir(), ".local/state/kasor-rooms", mode));
  const store = send ? roomStore(directory) : undefined;
  const file = join(directory, "run.json");
  const record = resolve(env.RECORD ?? join(directory, "record.json"));
  const previous: Run | undefined = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
  const spec = env.PACKS ?? previous?.packs ?? "eionepiece_25:25,eionepiece_50:50";
  if (previous && (previous.mode !== mode || previous.packs !== spec))
    throw Error("Use the original MODE and PACKS for this WORK_DIR");
  const { packs, entry } = parsePacks(spec);
  const pool = await readPool(rpc);
  const parties = pool.settings.parties;
  if (parties.usdcMint !== mint) throw Error("Unexpected devnet mint");
  const poolUsdc = await sdk.findMysteryPoolUsdcAddress();
  const available = tokenBalance((await roomAccounts(rpc, [poolUsdc]))[0], mint);
  const plan = { mode, packs, entry, pool, available, program: sdk.KASOR_ROOMS_PROGRAM_ADDRESS, genesis };
  console.log(json(plan));
  if (!send && !previous) return;
  if (
    !previous &&
    (pool.settings.paused ||
      packs.some((p) => p.price > pool.settings.largestPrice) ||
      available < entry * 2n)
  )
    throw Error("Pool cannot back these Packs");
  const serverFile = env.SERVER_KEY_FILE ?? "";
  const funderFile = env.FUNDER_KEY_FILE ?? "";
  if (send && (!serverFile || !funderFile)) throw Error("Set SERVER_KEY_FILE and FUNDER_KEY_FILE");
  const load = (path: string) => signerOf({ kind: "file", path });
  const server = send ? await load(serverFile) : createNoopSigner(parties.server);
  if (server.address !== parties.server) throw Error("Wrong pool server");
  if (send) {
    mkdirSync(dirname(record), { recursive: true });
    if (
      [
        file,
        join(directory, "player-0.seed"),
        join(directory, "player-1.seed"),
        resolve(serverFile),
        resolve(funderFile),
      ].includes(record)
    )
      throw Error("Use a separate RECORD file");
  }
  const players = send
    ? [await player(directory, 0, !!previous), await player(directory, 1, !!previous)]
    : (previous?.players ?? []).map((p) => createNoopSigner(p));
  const run: Run = previous ?? {
    id: randomBytes(32).toString("hex"),
    mode,
    packs: spec,
    players: players.map((p) => p.address),
    events: [],
    links: {},
  };
  if (players.length !== 2 || players.some((p, i) => p.address !== run.players[i]))
    throw Error("Player mismatch");
  const roomId = Uint8Array.from(Buffer.from(run.id, "hex"));
  const at = await roomAddresses(roomId, mint);
  if (record === join(directory, `${at.room}.json`)) throw Error("Use a separate RECORD file");
  const atas = await Promise.all(run.players.map((p) => sdk.findSlotUsdcAddress(p, mint)));
  const save = () => {
    if (send) {
      atomicJson(file, run);
      atomicJson(record, run);
    }
  };
  const seen = new Map<string, string>();
  function observe(kind: string, data: unknown) {
    const raw = json(data);
    if (seen.get(kind) === raw) return;
    seen.set(kind, raw);
    const value = JSON.parse(raw, (_, v) => {
      if (typeof v === "string" && isAddress(v)) run.links[v] = link("address", v);
      return v;
    });
    console.log(kind, raw);
    run.events.push({ time: new Date().toISOString(), kind, value });
    save();
  }
  observe("plan", { ...plan, ...at, players: run.players, atas, community });
  const now = () => BigInt(Math.floor(Date.now() / 1000));
  const funds = async () => {
    const accounts = await roomAccounts(rpc, [...atas, ...run.players, at.poolUsdc, server.address]);
    const balances = atas.map((_, i) => tokenBalance(accounts[i], mint));
    const lamports = accounts.slice(2).map((a) => a?.lamports ?? 0);
    observe("balances", {
      players: balances,
      playerLamports: lamports.slice(0, 2),
      pool: tokenBalance(accounts[4], mint),
      serverLamports: lamports[3],
    });
    return { balances, lamports };
  };
  const attempted = (a: Attempt) => {
    run.links[a.signature] = link("tx", a.signature);
    observe("attempt", a);
  };
  let snapshot: Snapshot;
  const chain = await roomChain({
    roomId,
    usdcMint: mint,
    rpc,
    server,
    seatSigner: (wallet) => {
      const signer = players.find((p) => p.address === wallet);
      if (!signer) throw Error("Unknown Player");
      return signer;
    },
    onAttempt: attempted,
    onHistory: (slot, history) => {
      for (const row of history) run.links[row.signature] = link("tx", row.signature);
      observe(`history-${slot}`, history);
    },
    onSnapshot: (s) => {
      snapshot = s;
      observe("snapshot", s);
    },
    onDelivery: (d) => {
      run.links[d.signature] = link("tx", d.signature);
      observe("delivery", d);
    },
    onLocation: (card, l) => observe("location", { card, ...l }),
  });
  snapshot = await chain.read(at.room);
  let initial = await funds();
  if (!store) return;
  if (!snapshot.room) {
    const funder = await load(funderFile);
    if (run.pending) {
      const height = (await rpc("getBlockHeight", [{ commitment: "finalized" }])) as number;
      const tx = await rpc("getTransaction", [
        run.pending.signature,
        { commitment: "finalized", encoding: "json", maxSupportedTransactionVersion: 0 },
      ]);
      if (!tx && height <= run.pending.lastValidBlockHeight)
        throw Error("Funding still pending. Resume after finalization or expiry.");
      delete run.pending;
      save();
      initial = await funds();
    }
    for (const i of [0, 1] as const) {
      const instructions = await fundingInstructions(
        funder,
        run.players[i],
        entry,
        initial.balances[i],
        BigInt(initial.lamports[i]),
      );
      if (instructions.length) {
        const signature = await sendRoomTransaction(rpc, funder, instructions, (a) => {
          run.pending = a;
          attempted(a);
        });
        delete run.pending;
        observe("funded", { i, signature });
      }
    }
    const funded = await funds();
    if (funded.balances.some((amount) => amount < entry)) throw Error("Player funding not finalized");
  }
  const vault = devnetVault(
    mode,
    () => snapshot,
    fetch,
    (memo, receipt) => {
      run.links[receipt.signature] = link("tx", receipt.signature);
      observe("opening", { memo, ...receipt });
    },
  );
  const generate = vault.generatePack;
  vault.generatePack = async (slot, code) => {
    const order = await generate(slot, code);
    const index = slot === at.firstSlot ? 0 : 1;
    // Check the signed price and buyer before either Player pays an Entry.
    await sdk.paySlotInstructions({
      ...at,
      ...order,
      server,
      index,
      slot,
      slotUsdc: index === 0 ? at.firstSlotUsdc : at.secondSlotUsdc,
      price: packs[index].price,
      vaultSigner: parties.vaultSigner,
      vaultTreasury: parties.vaultTreasury,
    });
    observe("pack", { slot, code, memo: order.memo });
    return order;
  };
  const runner = createRoomRunner(
    {
      chain,
      now,
      store,
      vault,
      alert: (room, index, reason, card) => observe("alert", { room, index, reason, card }),
    },
    { open: true },
  );
  const seat = (i: number) => ({ player: run.players[i], mint: community });
  if (!snapshot.room) await runner.create({ roomId, first: seat(0), packs, entry });
  for (;;) {
    snapshot = await chain.read(at.room);
    const r = snapshot.room;
    if (!r) throw Error("Room not finalized");
    await funds();
    const pending =
      snapshot.vault > r.reserveLeft || r.owed.some((n) => n > 0n) || snapshot.balances.some((n) => n > 0n);
    if (r.state === "Closed" || (r.state === "Unwound" && !pending && r.reserveLeft === 0n))
      throw Error("Room ended without an Assignment");
    const result = progress(
      mode,
      r.slots.map((s) => s.state),
      pending,
    );
    if (result === "wait" && now() <= r.slots[1].limit) {
      observe("resumeAfter", new Date(Number(r.slots[1].limit + 1n) * 1000).toISOString());
      return;
    }
    if (result === "unexpected") throw Error("Room settled outside requested mode");
    if (result === "done" && r.reserveLeft === 0n && snapshot.vault === 0n) {
      await verifyOwners(snapshot, chain.location);
      for (const account of [at.room, at.allocation, at.firstSlot, at.secondSlot]) {
        const rows = (await rpc("getSignaturesForAddress", [
          account,
          { commitment: "finalized", limit: 100 },
        ])) as { signature: string }[];
        for (const row of rows) run.links[row.signature] = link("tx", row.signature);
        observe(`history-${account}`, rows);
      }
      observe("complete", { mode, room: at.room });
      return;
    }
    await runner.step(roomId, seat(1));
    await pause(4000);
  }
}
async function verifyOwners(s: Snapshot, location: RoomRunnerDeps["chain"]["location"]) {
  if (!s.room || s.allocation?.state !== "assigned") throw Error("No Assignment");
  for (const i of [0, 1] as const) {
    const slot = s.room.slots[i];
    if (slot.state !== "Delivered") continue;
    const held = await location(slot.card);
    if (
      held?.owner !== s.room.seats[sdk.packOfSeat(s.allocation.bit, i)].player ||
      held.standard !== slot.standard
    )
      throw Error("Card ownership not confirmed. Resume to check again.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).catch((error) => {
    console.error(error.name, error.message);
    process.exitCode = 1;
  });
}
