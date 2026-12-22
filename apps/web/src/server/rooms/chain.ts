import { setTimeout as pause } from "node:timers/promises";
import * as sdk from "@kasor/sdk";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getAddressDecoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getTransactionEncoder,
  type Instruction,
  pipe,
  type ReadonlyUint8Array,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type TransactionSigner,
} from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import { checkDelivery, compressedCardOf } from "../purchases/delivery";
import type { Offer, Receipt, RoomRunnerDeps, RoomView, Snapshot } from "./runner";

export type RoomRpc = (method: string, params: unknown[] | Record<string, unknown>) => Promise<unknown>;
type Chain = RoomRunnerDeps["chain"];
type Index = sdk.SlotIndex;
type Card = Parameters<Chain["deliver"]>[2];
type Account = { lamports: number; owner: Address; data: [string, string] };
const finalized = { commitment: "finalized" };
const config = { ...finalized, encoding: "base64" };
const parsed = { ...finalized, encoding: "jsonParsed", maxSupportedTransactionVersion: 0 };
const bytes = (acc: Account) => Buffer.from(acc.data[0], "base64");
function failure(message: string, logs: string[] = []) {
  const stack: string[] = [];
  let name: string | undefined;
  for (const line of logs) {
    const invoke = /^Program (\S+) invoke \[(\d+)\]$/.exec(line);
    if (invoke) {
      if (Number(invoke[2]) !== stack.length + 1) return new Error(message);
      stack.push(invoke[1]);
      continue;
    }
    const end = /^Program (\S+) (success|failed:)/.exec(line);
    if (end) {
      if (stack.pop() !== end[1]) break;
      if (end[1] === sdk.KASOR_ROOMS_PROGRAM_ADDRESS && end[2] === "success") name = undefined;
      continue;
    }
    if (stack.at(-1) === sdk.KASOR_ROOMS_PROGRAM_ADDRESS) {
      const anchor = /^Program log: AnchorError .*?Error Code: (\w+)\./.exec(line);
      if (anchor) name = anchor[1];
    }
  }
  return Object.assign(new Error(`${message} ${logs.slice(-6).join(" ")}`), {
    name: name ?? "RoomTransactionFailed",
  });
}
export function roomRpc(url: string, fetchFn: typeof fetch = fetch, timeout = 20000): RoomRpc {
  return async (method, params) => {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(timeout),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) throw Error(`RPC ${method} returned ${res.status}`);
    const json = await res.json();
    if (json.error) throw failure(json.error.message, json.error.data?.logs ?? []);
    if (!("result" in json)) throw Error("Missing RPC result");
    return json.result;
  };
}

export type Attempt = {
  /** What the transaction does to the room, such as `pay0`. */
  what?: string;
  signature: string;
  lastValidBlockHeight: number;
  accounts: string[];
};
type SentHook = (attempt: Attempt) => void;
export async function sendRoomTransaction(
  rpc: RoomRpc,
  payer: TransactionSigner,
  instructions: Instruction[],
  onAttempt?: SentHook,
) {
  const { value } = (await rpc("getLatestBlockhash", [{ commitment: "confirmed" }])) as {
    value: { blockhash: string; lastValidBlockHeight: number };
  };
  const tx = await sdk.buildSignedTransaction({
    feePayer: payer,
    instructions,
    blockhash: {
      blockhash: blockhash(value.blockhash),
      lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
    },
  });
  const signature = getSignatureFromTransaction(tx);
  const accounts = [
    payer.address,
    ...instructions.flatMap((ix) => [ix.programAddress, ...(ix.accounts ?? []).map((a) => a.address)]),
  ];
  onAttempt?.({
    signature,
    lastValidBlockHeight: value.lastValidBlockHeight,
    accounts: [...new Set(accounts)],
  });
  await rpc("sendTransaction", [
    getBase64EncodedWireTransaction(tx),
    { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 5 },
  ]);
  const end = Date.now() + 90000;
  do {
    const landed = (await rpc("getTransaction", [signature, parsed])) as {
      meta?: { err: unknown; logMessages: string[] | null };
    } | null;
    if (landed?.meta) {
      if (landed.meta.err !== null) throw failure(`Failed ${signature}`, landed.meta.logMessages ?? []);
      return signature;
    }
    await pause(1500);
  } while (Date.now() < end);
  throw Error(`Finalization unknown for ${signature}`);
}
type Joining = Parameters<typeof sdk.getJoinRoomInstruction>[0];
type Opening = Joining & { roomId: ReadonlyUint8Array };
/** A Player's signature says which kind of room they meant, so each kind has instructions of its own. */
const openInstruction = (funds: Opening, { mode, packs, entry }: Offer) =>
  mode === "battle"
    ? sdk.getOpenBattleInstruction({ ...funds, pack: packs[0] })
    : sdk.getOpenRoomInstruction({ ...funds, packs, entry });
const joinInstruction = (funds: Joining, mode: RoomView["mode"]) =>
  mode === "battle" ? sdk.getJoinBattleInstruction(funds) : sdk.getJoinRoomInstruction(funds);
export async function roomAddresses(roomId: ReadonlyUint8Array, usdcMint: Address) {
  const room = await sdk.findRoomAddress(roomId);
  const firstSlot = await sdk.findSlotAddress(room, 0),
    secondSlot = await sdk.findSlotAddress(room, 1);
  return {
    room,
    usdcMint,
    firstSlot,
    secondSlot,
    firstSlotUsdc: await sdk.findSlotUsdcAddress(firstSlot, usdcMint),
    secondSlotUsdc: await sdk.findSlotUsdcAddress(secondSlot, usdcMint),
    vault: await sdk.findRoomVaultAddress(room),
    allocation: await sdk.findFundedAllocationAddress(roomId),
    pool: await sdk.findMysteryPoolAddress(),
    poolUsdc: await sdk.findMysteryPoolUsdcAddress(),
  };
}
export function tokenBalance(acc: Account | null, mint: Address) {
  if (acc === null) return 0n;
  const data = bytes(acc);
  if (
    acc.owner !== sdk.TOKEN_PROGRAM_ADDRESS ||
    data.length < 72 ||
    getAddressDecoder().decode(data) !== mint
  )
    throw Error("Wrong token account");
  return data.readBigUInt64LE(64);
}
export async function roomAccounts(rpc: RoomRpc, keys: Address[], commitment = "finalized") {
  const { value } = (await rpc("getMultipleAccounts", [keys, { ...config, commitment }])) as {
    value: (Account | null)[];
  };
  if (value.length !== keys.length) throw Error("Incomplete snapshot");
  return value;
}
function programBytes(acc: Account) {
  if (acc.owner !== sdk.KASOR_ROOMS_PROGRAM_ADDRESS) throw Error("Wrong room program");
  return bytes(acc);
}
export async function readPool(rpc: RoomRpc) {
  const [pool] = await roomAccounts(rpc, [await sdk.findMysteryPoolAddress()]);
  if (!pool) throw Error("Missing Mystery pool");
  return sdk.decodeMysteryPool(programBytes(pool));
}
type HistoryRow = { signature: string; memo: string | null; err: unknown };
type Options = {
  rpc: RoomRpc;
  roomId: ReadonlyUint8Array;
  usdcMint: Address;
  server: TransactionSigner;
  seatSigner: (player: Address) => TransactionSigner;
  onAttempt?: SentHook;
  onSnapshot?: (snapshot: Snapshot) => void;
  onDelivery?: (receipt: Receipt) => void;
  onHistory?: (slot: Address, history: HistoryRow[]) => void;
  onLocation?: (card: Address, location: { standard: sdk.CardStandard; owner: Address }) => void;
};
export async function roomChain(options: Options): Promise<Chain> {
  const { rpc, server, roomId, usdcMint } = options;
  const at = await roomAddresses(roomId, usdcMint);
  const { room, vault, allocation, firstSlot, secondSlot, firstSlotUsdc, secondSlotUsdc } = at;
  const bound = (r: Address) => {
    if (r !== room) throw Error("WrongRoom");
    return at;
  };
  const slotAt = (index: Index) => ({
    ...at,
    index,
    slot: index === 0 ? firstSlot : secondSlot,
    slotUsdc: index === 0 ? firstSlotUsdc : secondSlotUsdc,
  });
  let latest: Snapshot | undefined;
  const state = (r: Address) => {
    bound(r);
    if (!latest?.room) throw Error("Read room before sending");
    return latest.room;
  };
  const send = (r: Address, what: string, ...instructions: Instruction[]) => {
    bound(r);
    return sendRoomTransaction(rpc, server, instructions, (a) => options.onAttempt?.({ ...a, what }));
  };
  const budget = getSetComputeUnitLimitInstruction({ units: 600000 });
  const ata = (owner: Address) => sdk.findSlotUsdcAddress(owner, usdcMint);
  async function player(seat: sdk.RoomSeat) {
    const signer = options.seatSigner(seat.player);
    if (signer.address !== seat.player) throw Error("Wrong Player");
    return { player: signer, playerUsdc: await ata(seat.player), mint: seat.mint, server };
  }
  async function refund(r: Address, i: Index) {
    const player = state(r).seats[i].player;
    return { ...at, payer: server, player, playerUsdc: await ata(player), seat: i };
  }
  async function account(key: Address) {
    return ((await rpc("getAccountInfo", [key, config])) as { value: Account | null }).value;
  }
  async function metadata(card: Address) {
    const m = await account(await sdk.findPnftMetadataAddress(card));
    if (m?.owner !== sdk.TOKEN_METADATA_PROGRAM_ADDRESS) throw Error("Missing Card metadata");
    return bytes(m);
  }
  async function locate(card: Address) {
    const a = await account(card);
    if (!a || sdk.holdsNoAccount({ owner: a.owner, data: bytes(a) })) {
      const asset = (await rpc("getAsset", { id: card })) as { ownership?: { owner?: string } };
      if (sdk.isLiveCompressedCard(card, asset) && asset.ownership?.owner)
        return { standard: "compressed" as const, owner: address(asset.ownership.owner) };
      return;
    }
    if (a.owner === sdk.MPL_CORE_PROGRAM_ADDRESS) {
      const core = sdk.parseCoreAsset(bytes(a));
      if (core) return { standard: "core" as const, owner: core.holder };
      return;
    }
    if (a.owner !== sdk.TOKEN_PROGRAM_ADDRESS) return;
    const found = sdk.splitCardOf(card, { owner: a.owner, metadata: await metadata(card) });
    if (!found) return;
    const { value } = (await rpc("getTokenLargestAccounts", [card, finalized])) as {
      value: { address: string; amount: string }[];
    };
    const holder = value.find((t) => t.amount === "1");
    if (!holder) return;
    const token = await account(address(holder.address));
    if (token && tokenBalance(token, card) === 1n)
      return { standard: found.standard, owner: getAddressDecoder().decode(bytes(token), 32) };
  }
  async function delivery(slot: Address, memo: string, receipt?: Receipt) {
    if (slot !== firstSlot && slot !== secondSlot) throw Error("Wrong Slot");
    const verified = (card: string, signature: string, transaction: unknown) => {
      const parsedTx = transaction as { transaction?: { signatures?: string[] } };
      return (
        parsedTx.transaction?.signatures?.[0] === signature &&
        checkDelivery(transaction, { memo, card, wallet: slot, feePayer: state(room).parties.vaultSigner }).ok
      );
    };
    if (receipt) {
      const transaction = await rpc("getTransaction", [receipt.signature, parsed]).catch(() => null);
      if (transaction && verified(receipt.card, receipt.signature, transaction)) {
        options.onDelivery?.(receipt);
        return { card: receipt.card, transaction };
      }
    }
    // The Vault reply may have been lost. Recover only a finalized transfer with this Pack's send memo.
    const history = (await rpc("getSignaturesForAddress", [
      slot,
      { ...finalized, limit: 100 },
    ])) as HistoryRow[];
    options.onHistory?.(slot, history);
    for (const row of history) {
      if (row.err || !row.memo?.includes(`${memo}:send:`)) continue;
      const transaction = (await rpc("getTransaction", [row.signature, parsed])) as {
        transaction?: {
          message?: { instructions?: { accounts?: string[]; data?: string; programId: string }[] };
        };
        meta?: { postTokenBalances?: { mint: string; owner: string }[] };
      };
      const ix = transaction?.transaction?.message?.instructions?.[1];
      if (!ix?.accounts) continue;
      const id =
        ix.programId === sdk.BUBBLEGUM_PROGRAM_ADDRESS
          ? compressedCardOf(ix.accounts, ix.data)
          : ix.programId === sdk.MPL_CORE_PROGRAM_ADDRESS
            ? ix.accounts[0]
            : transaction.meta?.postTokenBalances?.find((b) => b.owner === slot)?.mint;
      if (id && verified(id, row.signature, transaction)) {
        const card = address(id);
        options.onDelivery?.({ card, signature: row.signature });
        return { card, transaction };
      }
    }
  }
  async function strayed(slot: Address, memo: string, { card, signature }: Receipt) {
    const transaction = await rpc("getTransaction", [signature, parsed]);
    const wanted = { memo, card, wallet: slot, feePayer: state(room).parties.vaultSigner };
    return !!transaction && !checkDelivery(transaction, wanted).ok;
  }
  /** A Battle has no Allocation, and the program refuses an address where none is expected. */
  const result = (r: Address) => (state(r).mode === "battle" ? undefined : allocation);
  /** Whose a Slot is: in a Battle the Seat the caller read from the values, else what the Assignment says. */
  function assignee(r: Address, index: Index, owner?: Index) {
    const { mode, seats } = state(r);
    if (mode === "battle") {
      if (owner === undefined) throw Error("NotDecided");
      return seats[owner].player;
    }
    const assignment = latest?.allocation;
    if (assignment?.state !== "assigned") throw Error("NotAssigned");
    return seats[sdk.packOfSeat(assignment.bit, index)].player;
  }
  async function move(
    r: Address,
    index: Index,
    { card, standard }: Card,
    action: "deliver" | "hold" | "send" | "release",
    recipient: Address,
  ) {
    const args = { ...slotAt(index), allocation: result(r), caller: server, card, recipient };
    let ix: Instruction;
    switch (standard) {
      case "core": {
        const a = await account(card);
        const core = a?.owner === sdk.MPL_CORE_PROGRAM_ADDRESS && sdk.parseCoreAsset(bytes(a));
        if (!core) throw Error("CardNotReadable");
        const build = action === "release" ? sdk.getReleaseCoreInstruction : sdk.getDeliverCoreInstruction;
        ix = build({ ...args, collection: core.collection });
        break;
      }
      case "compressed": {
        const leaf = await sdk.fetchCompressedCard({
          card,
          das: (method, params) => rpc(method, params),
          treeShape: async (tree) => {
            const a = await account(tree);
            if (!a) throw Error("Missing tree");
            return sdk.treeShapeOf(bytes(a));
          },
        });
        if (!leaf) throw Error("DAS proof unavailable");
        const build =
          action === "release" ? sdk.getReleaseCompressedInstruction : sdk.getDeliverCompressedInstruction;
        ix = await build({ ...args, card: leaf });
        break;
      }
      case "pnft": {
        const facts = sdk.decodePnftMetadata(await metadata(card));
        if (facts?.mint !== card) throw Error("CardNotReadable");
        const build = {
          deliver: sdk.getDeliverPnftInstruction,
          hold: sdk.getHoldPnftInstruction,
          send: sdk.getSendPnftInstruction,
          release: sdk.getReleasePnftInstruction,
        }[action];
        ix = await build({ ...args, ruleSet: facts.ruleSet });
        break;
      }
      case "legacy": {
        const build = {
          deliver: sdk.getDeliverLegacyInstruction,
          hold: sdk.getHoldLegacyInstruction,
          send: sdk.getSendLegacyInstruction,
          release: sdk.getReleaseLegacyInstruction,
        }[action];
        ix = await build(args);
        break;
      }
    }
    return send(r, `${action}${index}`, budget, ix);
  }
  return {
    async read(r) {
      bound(r);
      const [a, b, first, second, v] = await roomAccounts(rpc, [
        room,
        allocation,
        firstSlotUsdc,
        secondSlotUsdc,
        vault,
      ]);
      const decoded = a ? sdk.decodeRoom(programBytes(a)) : undefined;
      if (decoded && (decoded.parties.usdcMint !== usdcMint || decoded.parties.server !== server.address))
        throw Error("Wrong room parties");
      latest = {
        room: decoded,
        allocation: b ? sdk.decodeAllocation(programBytes(b)) : undefined,
        balances: [tokenBalance(first, usdcMint), tokenBalance(second, usdcMint)],
        vault: tokenBalance(v, usdcMint),
      };
      options.onSnapshot?.(latest);
      return latest;
    },
    delivery,
    strayed,
    async location(card) {
      const found = await locate(card);
      if (found) options.onLocation?.(card, found);
      return found;
    },
    async openRoom(offer) {
      return send(
        await sdk.findRoomAddress(offer.roomId),
        "open",
        budget,
        openInstruction({ ...at, roomId, ...(await player(offer.first)) }, offer),
      );
    },
    async recordValue(r, index, { verification, expiresAt, quoteId, ...price }) {
      const signed = {
        programAddress: address("Ed25519SigVerify111111111111111111111111111"),
        data: new Uint8Array(Buffer.from(verification, "base64")),
      };
      const terms = { ...price, expiresAt: BigInt(expiresAt), quoteId: BigInt(quoteId) };
      const record = sdk.getRecordValueInstruction({ ...terms, room, index, ed25519Index: 1 });
      return send(r, `value${index}`, budget, signed, record);
    },
    async joinRoom(r, seat) {
      return send(r, "join", budget, joinInstruction({ ...at, ...(await player(seat)) }, state(r).mode));
    },
    async expireRoom(r) {
      return send(r, "expire", sdk.getExpireFundedRoomInstruction(await refund(r, 0)));
    },
    async paySlot(r, index, order) {
      const view = state(r);
      return send(
        r,
        `pay${index}`,
        ...(await sdk.paySlotInstructions({
          ...slotAt(index),
          server,
          ...order,
          vaultSigner: view.parties.vaultSigner,
          vaultTreasury: view.parties.vaultTreasury,
          price: view.packs[index].price,
        })),
      );
    },
    requestRoomAssignment: (r) =>
      send(r, "assignment", budget, sdk.getRequestRoomAssignmentInstruction({ ...at, payer: server })),
    unwindRoom: (r, withAllocation) =>
      send(
        r,
        "unwind",
        sdk.getUnwindRoomInstruction({ ...at, allocation: withAllocation ? allocation : undefined }),
      ),
    async payOwed(r, i) {
      return send(r, `owed${i}`, sdk.getPayOwedInstruction(await refund(r, i)));
    },
    compensate: async (r, index) =>
      send(r, `compensate${index}`, sdk.getCompensateInstruction({ room, index, allocation: result(r) })),
    deliver: async (r, i, c, owner) => move(r, i, c, "deliver", assignee(r, i, owner)),
    hold: async (r, i, c, owner) => move(r, i, c, "hold", assignee(r, i, owner)),
    async sendHeld(r, i, c, to) {
      if (state(r).mode !== "battle" && to !== assignee(r, i)) throw Error("WrongRecipient");
      return move(r, i, c, "send", to);
    },
    async release(r, i, c, caller) {
      if (caller !== server.address) throw Error("NotTheServer");
      return move(r, i, c, "release", state(r).parties.treasury);
    },
    sweepSlot: (r, index) => send(r, `sweep${index}`, sdk.getSweepSlotInstruction(slotAt(index))),
    sweepRoom: (r) => send(r, "sweep", sdk.getSweepRoomInstruction(at)),
  };
}

/** An Entry, or the first Player's way out, for the Player's own wallet to sign first. They pay its network fee. */
export async function entryTransaction(
  rpc: RoomRpc,
  {
    kind,
    offer,
    seat,
    usdcMint,
    server,
  }: {
    kind: "open" | "join" | "leave";
    offer: Offer;
    seat: sdk.RoomSeat;
    usdcMint: Address;
    server: Address;
  },
) {
  const at = await roomAddresses(offer.roomId, usdcMint);
  const player = createNoopSigner(seat.player);
  const funds = {
    ...at,
    ...seat,
    player,
    playerUsdc: await sdk.findSlotUsdcAddress(seat.player, usdcMint),
    server: createNoopSigner(server),
  };
  const instruction = {
    open: () => openInstruction({ ...funds, roomId: offer.roomId }, offer),
    join: () => joinInstruction(funds, offer.mode),
    leave: () => sdk.getLeaveRoomInstruction(funds),
  }[kind]();
  const { value } = (await rpc("getLatestBlockhash", [{ commitment: "confirmed" }])) as {
    value: { blockhash: string; lastValidBlockHeight: number };
  };
  const transaction = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(seat.player, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          {
            blockhash: blockhash(value.blockhash),
            lastValidBlockHeight: BigInt(value.lastValidBlockHeight),
          },
          m,
        ),
      (m) =>
        appendTransactionMessageInstructions(
          [getSetComputeUnitLimitInstruction({ units: 600000 }), instruction],
          m,
        ),
    ),
  );
  return {
    transaction: new Uint8Array(getTransactionEncoder().encode(transaction)),
    lastValid: value.lastValidBlockHeight,
  };
}
