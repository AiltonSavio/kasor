import {
  fetchConfig,
  findAssociatedTokenPda,
  findConfigPda,
  type SlotIndex,
  TOKEN_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import {
  type Address,
  address,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getTransactionDecoder,
  type KeyPairSigner,
  partiallySignTransaction,
} from "@solana/kit";
import { rpc as chainRpc } from "@/lib/chain";
import { NETWORK, serverRpcUrl, USDC_MINT } from "@/lib/config";
import type { RoomResult } from "@/lib/games/rooms";
import { gameSaleId } from "@/lib/games/saleSecret";
import { boardStore } from "../board";
import { settleAttempt } from "../checkout/issuedTransaction";
import { checkoutRecords } from "../checkout/runtime";
import { cycle } from "../originWork";
import { catalogueToSellFrom } from "../packCatalogue";
import { vaultValue } from "../packSplit/vaultValue";
import { alertTo } from "../purchases/runtime";
import { keySource, signerOf } from "../serverKey";
import { vaultApi } from "../vaultApi";
import { cardQuote } from "./battleValue";
import {
  entryTransaction,
  readPool,
  roomAccounts,
  roomAddresses,
  roomChain,
  roomRpc,
  tokenBalance,
} from "./chain";
import { createEntries, offerOf } from "./entries";
import { FUNDED_ROOMS_OPEN } from "./gate";
import { createPlay } from "./play";
import type { FundedRooms } from "./records";
import { fundedRecords, roomMatching } from "./runtime";
import { gameSales } from "./sales";
import { roomVault } from "./vault";

const TICK_MS = 2_500;
/** How long until finished rooms' Cards without a checkout are read again. */
const PAST_AGAIN_MS = 10 * 60_000;
/** A Player gets at least this many blocks, about 24 seconds, to sign an Entry handed out before. */
const SIGNING_BLOCKS = 60;
const POOL_FOR_MS = 10_000;
const alert = alertTo("rooms");
const finalized = { commitment: "finalized" };
type Status = { confirmationStatus: string | null; err: unknown } | null;

function createLane(server: KeyPairSigner, records: FundedRooms) {
  const rpc = roomRpc(serverRpcUrl());
  const matches = () => {
    const open = roomMatching();
    if (!open) throw new Error("Rooms closed");
    return open;
  };
  async function outcome(signature: string, lastValid: number) {
    const attempt = await settleAttempt(signature, BigInt(lastValid), {
      status: async (s) =>
        (
          (await rpc("getSignatureStatuses", [[s], { searchTransactionHistory: true }])) as {
            value: Status[];
          }
        ).value[0] ?? null,
      finalizedHeight: async () => BigInt((await rpc("getBlockHeight", [finalized])) as number),
    });
    return attempt === "landed" || attempt === "unknown" ? attempt : ("dead" as const);
  }
  const send = async (wire: string) => {
    await rpc("sendTransaction", [
      wire,
      { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 5 },
    ]);
  };
  async function quotePolicy() {
    const [config] = await findConfigPda();
    const { ccProgram, ccPolicy, usdcMint } = (await fetchConfig(chainRpc, config)).data;
    const [policy] = await roomAccounts(rpc, [ccPolicy]);
    const policyData =
      policy?.owner === ccProgram ? new Uint8Array(Buffer.from(policy.data[0], "base64")) : null;
    return { ccProgram, usdcMint, policyData };
  }
  /** The Vault's Quote for a Card, for the address that holds it. */
  async function askQuote(holder: Address, card: Address) {
    const res = await vaultApi()("/api/buyback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ playerAddress: holder, nftAddress: card, sellerProgram: "kasor" }),
      signal: AbortSignal.timeout(9_000),
    });
    const { quote } = (await res.json().catch(() => ({}))) as { quote?: unknown };
    return { quote, status: res.status };
  }
  const play = createPlay({
    now: Date.now,
    records,
    async machine(game, onAttempt) {
      return {
        vault: {
          ...roomVault(),
          async cardQuote({ card, holder, memo }) {
            const [policy, { quote }] = await Promise.all([quotePolicy(), askQuote(holder, card)]);
            return cardQuote({ quote, card, holder, memo, policy });
          },
        },
        chain: await roomChain({
          rpc,
          server,
          roomId: game.roomId,
          usdcMint: USDC_MINT,
          onAttempt,
          seatSigner: () => {
            throw new Error("A Player signs their own Entry");
          },
        }),
      };
    },
    async signedValue({ holder, card, cents, buybackBps }) {
      if (!buybackBps) throw new Error("No buyback share was kept with this room");
      const [policy, { quote, status }] = await Promise.all([quotePolicy(), askQuote(holder, card)]);
      const value = await vaultValue({
        quote,
        holder,
        card,
        stated: cents / 100,
        buybackBps,
        policy,
        now: Math.floor(Date.now() / 1000),
      });
      if ("refused" in value) throw new Error(`${value.refused} (${status})`);
      return value.cents;
    },
    async landed(signature) {
      const tx = (await rpc("getTransaction", [
        signature,
        { ...finalized, encoding: "json", maxSupportedTransactionVersion: 0 },
      ])) as { blockTime?: number | null; meta?: { err: unknown } | null } | null;
      if (!tx?.meta || !tx.blockTime) return;
      return tx.meta.err === null ? tx.blockTime * 1000 : "failed";
    },
    async moved(game, index) {
      const { firstSlot, secondSlot } = await roomAddresses(game.roomId, USDC_MINT);
      const [last] = (await rpc("getSignaturesForAddress", [
        index === 0 ? firstSlot : secondSlot,
        { ...finalized, limit: 1 },
      ])) as { blockTime?: number | null }[];
      return last?.blockTime ? last.blockTime * 1000 : undefined;
    },
    outcome,
    send,
    record(game) {
      const board = boardStore();
      if (!board) throw new Error("No Leaderboard record on this server");
      board.record(game);
    },
    async recorded(room, slot) {
      const store = checkoutRecords()?.store;
      return !!store?.get(await gameSaleId(room, slot));
    },
    async handedOver(card) {
      const store = checkoutRecords()?.store;
      if (store) await gameSales(records, store).open(card);
    },
    release: (id) => matches().release(id),
    vacate: (id, player) => matches().vacate(id, player),
    guest: (id, host) => matches().guest(id, host),
    alert,
  });

  let pool: { at: number; value: ReturnType<typeof readPool> } | undefined;
  /** The Mystery pool's settings, while this server's key is the one it names. */
  async function settings() {
    if (!pool || Date.now() - pool.at > POOL_FOR_MS) {
      pool = { at: Date.now(), value: readPool(rpc) };
      pool.value.catch(() => {
        pool = undefined;
      });
    }
    const { settings } = await pool.value;
    return settings;
  }
  let said = "";
  function closed(reason: string) {
    if (reason !== said) alert("rooms-take-no-entry", { reason });
    said = reason;
    return false;
  }
  async function taking() {
    if (!FUNDED_ROOMS_OPEN) return false;
    if (!boardStore()) return closed("no Leaderboard record");
    try {
      const { parties, paused } = await settings();
      if (parties.server !== server.address) return closed("the pool names another server key");
      if (paused) return closed("the pool is paused");
    } catch (error) {
      return closed(`the pool could not be read: ${String(error)}`);
    }
    said = "";
    return true;
  }
  const entries = createEntries({
    network: NETWORK,
    now: Date.now,
    records,
    room: (id) => matches().read(id).room,
    hold: (id, seats, until) => matches().hold(id, seats, until),
    offer: (input) => matches().offer(input),
    take: (input, taking) => matches().take(input, taking),
    vacate: (id, player) => matches().vacate(id, player),
    async backing(packs) {
      if (!(await taking())) return;
      const { largestPrice } = await settings();
      if (packs.some((pack) => pack.price > largestPrice)) return;
      const { poolUsdc } = await roomAddresses(new Uint8Array(32), USDC_MINT);
      const [account] = await roomAccounts(rpc, [poolUsdc]);
      return tokenBalance(account, USDC_MINT);
    },
    async holds(player) {
      const [token] = await findAssociatedTokenPda({
        owner: player,
        mint: USDC_MINT,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      });
      const [account] = await roomAccounts(rpc, [token], "confirmed");
      return account ? tokenBalance(account, USDC_MINT) : 0n;
    },
    async lands(bytes) {
      const answer = (await rpc("simulateTransaction", [
        Buffer.from(bytes).toString("base64"),
        { encoding: "base64", commitment: "confirmed", sigVerify: false },
      ])) as { value: { err: unknown } };
      return answer.value.err === null;
    },
    view: async (game) => (await play.read(game)).room,
    async reserve(offer) {
      const game = records.at(offer.roomId);
      if (!game) throw new Error("Unknown room");
      if (!records.shares(game.id)) {
        const packs = (await catalogueToSellFrom())?.packs ?? [];
        const [first, second] = offer.packs.map(({ code }) => packs.find((p) => p.code === code)?.buybackPct);
        if (!first || !second) throw new Error("Pack list unavailable");
        records.keepShares(game.id, [Math.round(first * 100), Math.round(second * 100)]);
      }
      return (await play.runner(game)).reserve(offer);
    },
    signable: async (lastValid) =>
      ((await rpc("getBlockHeight", [{ commitment: "confirmed" }])) as number) + SIGNING_BLOCKS < lastValid,
    build(game, kind, seat: SlotIndex) {
      const { player, mint } = game.seats[seat];
      return entryTransaction(rpc, {
        kind,
        offer: offerOf(game),
        seat: { player: address(player), mint: address(mint) },
        usdcMint: USDC_MINT,
        server: server.address,
      });
    },
    async cosign(bytes) {
      const tx = getTransactionDecoder().decode(bytes);
      const signed =
        server.address in tx.signatures ? await partiallySignTransaction([server.keyPair], tx) : tx;
      return {
        signature: getSignatureFromTransaction(signed),
        wire: getBase64EncodedWireTransaction(signed),
      };
    },
    send,
    outcome,
  });
  return { play, entries, taking };
}
type Lane = ReturnType<typeof createLane>;
// Next can load separate copies of instrumentation and route modules.
const key = Symbol.for("kasor.fundedRooms");
const slot = globalThis as unknown as { [key]?: Lane };
export const fundedRooms = () => slot[key];

/** Starts the loop that carries every paid room to its end. It runs while new Entries are closed too. */
export async function startFundedRooms(env: NodeJS.ProcessEnv = process.env) {
  if (slot[key] || env.KASOR_MODE === "held") return;
  const source = keySource(env, "ROOM_SERVER_KEY");
  const records = fundedRecords();
  if (!source || !records || !roomMatching()) return;
  try {
    const lane = createLane(await signerOf(source), records);
    slot[key] = lane;
    // A room still busy with its last step is skipped, so one slow room never holds the others up.
    setInterval(() => cycle(lane.play.tick), TICK_MS).unref();
    const past = async (tries: number) => {
      if (!(await lane.play.pastSales()) && tries > 1)
        setTimeout(() => cycle(() => past(tries - 1)), PAST_AGAIN_MS).unref();
    };
    cycle(() => past(5));
    console.log(
      JSON.stringify({ level: "info", msg: "funded-rooms-on", network: NETWORK, everyMs: TICK_MS }),
    );
  } catch (error) {
    alert("funded-rooms-off", { reason: String(error) });
  }
}

/** A room as its page reads it, with what its Entries have done so far. */
export async function withPlay<T extends Pick<RoomResult, "room">>(
  result: T,
): Promise<T & Pick<RoomResult, "play" | "paying">> {
  const lane = fundedRooms();
  if (!lane) return result;
  const [play, paying] = await Promise.all([
    result.room ? lane.play.view(result.room.id) : undefined,
    lane.taking(),
  ]);
  return { ...result, paying, ...(play ? { play } : {}) };
}
