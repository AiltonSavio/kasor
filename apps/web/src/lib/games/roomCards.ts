// Where a room's Card is, and the instructions that price it and move it. The room server and a Player's browser both use these.
import * as sdk from "@kasor/sdk";
import {
  type Address,
  address,
  getAddressDecoder,
  type Instruction,
  type ReadonlyUint8Array,
  type TransactionSigner,
} from "@solana/kit";
import { fromBase64 } from "../base64";
import type { RoomRpc } from "./roomRpc";

/** What one Card's move may take. */
export const ROOM_UNITS = 600_000;
export type CardMove = "deliver" | "hold" | "send" | "release";
/** The Vault's signed price for the Card a Pack gave, wherever that Card is. */
export type CardQuote = {
  card: Address;
  holder: Address;
  destination: Address;
  price: bigint;
  expiresAt: number;
  quoteId: string;
  /** The Ed25519 instruction's data, in base64. */
  verification: string;
};
/** Every address of a room. */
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

type Account = { owner: Address; data: [string, string] };
const finalized = { commitment: "finalized" };
const bytesOf = (account: Account) => fromBase64(account.data[0]);

async function accountOf(rpc: RoomRpc, key: Address) {
  const config = { ...finalized, encoding: "base64" };
  return ((await rpc("getAccountInfo", [key, config])) as { value: Account | null }).value;
}
async function metadataOf(rpc: RoomRpc, card: Address) {
  const found = await accountOf(rpc, await sdk.findPnftMetadataAddress(card));
  if (found?.owner !== sdk.TOKEN_METADATA_PROGRAM_ADDRESS) throw Error("Missing Card metadata");
  return bytesOf(found);
}
/** Who a token account holds `card` for, when it holds one. */
function holderOf(account: Account | null, card: Address) {
  if (!account) return;
  const data = bytesOf(account);
  const decoder = getAddressDecoder();
  if (account.owner !== sdk.TOKEN_PROGRAM_ADDRESS || data.length < 72 || decoder.decode(data) !== card)
    throw Error("Wrong token account");
  const amount = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
  return amount === 1n ? decoder.decode(data, 32) : undefined;
}

export async function locateCard(
  rpc: RoomRpc,
  card: Address,
): Promise<{ standard: sdk.CardStandard; owner: Address } | undefined> {
  const a = await accountOf(rpc, card);
  if (!a || sdk.holdsNoAccount({ owner: a.owner, data: bytesOf(a) })) {
    const asset = (await rpc("getAsset", { id: card })) as { ownership?: { owner?: string } };
    if (sdk.isLiveCompressedCard(card, asset) && asset.ownership?.owner)
      return { standard: "compressed", owner: address(asset.ownership.owner) };
    return;
  }
  if (a.owner === sdk.MPL_CORE_PROGRAM_ADDRESS) {
    const core = sdk.parseCoreAsset(bytesOf(a));
    return core ? { standard: "core", owner: core.holder } : undefined;
  }
  if (a.owner !== sdk.TOKEN_PROGRAM_ADDRESS) return;
  const found = sdk.splitCardOf(card, { owner: a.owner, metadata: await metadataOf(rpc, card) });
  if (!found) return;
  const { value } = (await rpc("getTokenLargestAccounts", [card, finalized])) as {
    value: { address: string; amount: string }[];
  };
  const largest = value.find((t) => t.amount === "1");
  if (!largest) return;
  const owner = holderOf(await accountOf(rpc, address(largest.address)), card);
  return owner && { standard: found.standard, owner };
}

/** Brings a Slot's signed price to the program. `at` is where the first of the two instructions stands in its transaction. */
export function priceInstructions(
  { room, index, at }: { room: Address; index: sdk.SlotIndex; at: number },
  { verification, expiresAt, quoteId, ...price }: CardQuote,
): [Instruction, Instruction] {
  return [
    {
      programAddress: address("Ed25519SigVerify111111111111111111111111111"),
      data: fromBase64(verification),
    },
    sdk.getRecordValueInstruction({
      ...price,
      expiresAt: BigInt(expiresAt),
      quoteId: BigInt(quoteId),
      room,
      index,
      ed25519Index: at,
    }),
  ];
}

type Moving = Omit<Awaited<ReturnType<typeof roomAddresses>>, "allocation"> & {
  index: sdk.SlotIndex;
  slot: Address;
  allocation?: Address;
  caller: TransactionSigner;
  card: Address;
  recipient: Address;
};
/** Moves a Slot's Card, whatever its standard. */
export async function cardInstruction(
  rpc: RoomRpc,
  args: Moving,
  standard: sdk.CardStandard,
  action: CardMove,
): Promise<Instruction> {
  const { card } = args;
  switch (standard) {
    case "core": {
      const a = await accountOf(rpc, card);
      const core = a?.owner === sdk.MPL_CORE_PROGRAM_ADDRESS && sdk.parseCoreAsset(bytesOf(a));
      if (!core) throw Error("CardNotReadable");
      const build = action === "release" ? sdk.getReleaseCoreInstruction : sdk.getDeliverCoreInstruction;
      return build({ ...args, collection: core.collection });
    }
    case "compressed": {
      const leaf = await sdk.fetchCompressedCard({
        card,
        das: (method, params) => rpc(method, params),
        treeShape: async (tree) => {
          const a = await accountOf(rpc, tree);
          if (!a) throw Error("Missing tree");
          return sdk.treeShapeOf(bytesOf(a));
        },
      });
      if (!leaf) throw Error("DAS proof unavailable");
      const build =
        action === "release" ? sdk.getReleaseCompressedInstruction : sdk.getDeliverCompressedInstruction;
      return build({ ...args, card: leaf });
    }
    case "pnft": {
      const facts = sdk.decodePnftMetadata(await metadataOf(rpc, card));
      if (facts?.mint !== card) throw Error("CardNotReadable");
      const build = {
        deliver: sdk.getDeliverPnftInstruction,
        hold: sdk.getHoldPnftInstruction,
        send: sdk.getSendPnftInstruction,
        release: sdk.getReleasePnftInstruction,
      }[action];
      return build({ ...args, ruleSet: facts.ruleSet });
    }
    case "legacy": {
      const build = {
        deliver: sdk.getDeliverLegacyInstruction,
        hold: sdk.getHoldLegacyInstruction,
        send: sdk.getSendLegacyInstruction,
        release: sdk.getReleaseLegacyInstruction,
      }[action];
      return build(args);
    }
  }
}
