import { readFileSync } from "node:fs";
import {
  type Address,
  address,
  generateKeyPairSigner,
  getAddressDecoder,
  getAddressEncoder,
  type Instruction,
  lamports,
  signBytes,
} from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import * as sdk from "../src";
import {
  addCard,
  fixtureAccount,
  makeUpgradeable,
  newSvm,
  send,
  setTokenAccount,
  USDC,
  usdcAccountOf,
  USDC_MINT as usdcMint,
} from "./litesvm";
import { testQuote } from "./quote";

export type PackAnswer = {
  buyer: string;
  source: string;
  mint: string;
  treasury: string;
  price: number;
  feePayer: string;
  transaction: string;
  payMemo: string;
  machine: string;
};
export const answers: PackAnswer[] = JSON.parse(
  readFileSync(
    new URL("../../../programs/kasor_rooms/tests/fixtures/pack-messages.json", import.meta.url),
    "utf8",
  ),
).packs;
const input = answers[0];
const raw = (i: number) => Buffer.alloc(32, i);
const key = (i: number) => getAddressDecoder().decode(raw(i));
export const roomsBinary = new URL("../../../target/deploy/kasor_rooms.so", import.meta.url);
/** The rooms program with a pool of 300 USDC. Ana and Ben hold 100 each. */
export async function roomVm() {
  const server = await generateKeyPairSigner(),
    ana = await generateKeyPairSigner(),
    ben = await generateKeyPairSigner(),
    vaultSigner = await generateKeyPairSigner();
  const priceSigner = await generateKeyPairSigner();
  // Core, a Card's collection and the Vault's policy, which names `priceSigner`.
  const svm = await newSvm(server.address, priceSigner.address);
  const program = sdk.KASOR_ROOMS_PROGRAM_ADDRESS;
  const elf = new Uint8Array(readFileSync(roomsBinary));
  svm.addProgram(program, elf);
  await makeUpgradeable(svm, elf, server.address, program);
  svm.setAccount(fixtureAccount("usdc_mint"));
  for (const signer of [server, ana, ben]) {
    svm.airdrop(signer.address, lamports(10000000000n));
    setTokenAccount(
      svm,
      await usdcAccountOf(signer.address),
      signer.address,
      signer === server ? 300n * USDC : 100n * USDC,
    );
  }
  const vaultTreasury = address(input.treasury);
  setTokenAccount(svm, vaultTreasury, vaultSigner.address, 0n);
  const pool = await sdk.findMysteryPoolAddress(),
    poolUsdc = await sdk.findMysteryPoolUsdcAddress();
  const roomId = raw(55),
    room = await sdk.findRoomAddress(roomId),
    vault = await sdk.findRoomVaultAddress(room);
  const firstSlot = await sdk.findSlotAddress(room, 0),
    secondSlot = await sdk.findSlotAddress(room, 1);
  const common = {
    room,
    vault,
    pool,
    poolUsdc,
    usdcMint,
    server,
    firstSlot,
    secondSlot,
    firstSlotUsdc: await usdcAccountOf(firstSlot),
    secondSlotUsdc: await usdcAccountOf(secondSlot),
  };
  const run = (ix: Instruction) => send(svm, server, [ix]);
  await run(
    sdk.getInitMysteryPoolInstruction({
      ...common,
      admin: server,
      programData: await sdk.findProgramDataAddress(program),
      settings: {
        parties: {
          treasury: key(6),
          server: server.address,
          usdcMint,
          vaultSigner: vaultSigner.address,
          vaultTreasury,
          collection: fixtureAccount("collection").address,
        },
        largestPrice: 50n * USDC,
        paused: false,
      },
    }),
  );
  await run(
    sdk.getFundMysteryPoolInstruction({
      ...common,
      funder: server,
      funderUsdc: await usdcAccountOf(server.address),
      amount: 300n * USDC,
    }),
  );
  /** Pays Slot `index`'s $25 Pack with the captured message, made out to this VM's buyer and signed by its Vault. */
  async function pay(index: sdk.SlotIndex, payMemo = input.payMemo) {
    const slot = index ? secondSlot : firstSlot;
    const slotUsdc = index ? common.secondSlotUsdc : common.firstSlotUsdc;
    const wire = Buffer.from(input.transaction, "base64");
    const message = wire.subarray(129);
    for (const [old, next] of [
      [input.feePayer, vaultSigner.address],
      [input.buyer, slot],
      [input.source, slotUsdc],
    ] as const) {
      const encode = (v: string) => Buffer.from(getAddressEncoder().encode(address(v)));
      message.set(encode(next), message.indexOf(encode(old)));
    }
    message.set(Buffer.from(payMemo), message.indexOf(input.payMemo));
    wire.set(await signBytes(vaultSigner.keyPair.privateKey, message), 1);
    await send(
      svm,
      server,
      await sdk.paySlotInstructions({
        server,
        room,
        index,
        slot,
        slotUsdc,
        usdcMint,
        vaultTreasury,
        price: BigInt(input.price),
        payMemo,
        vaultSigner: vaultSigner.address,
        transaction: wire.toString("base64"),
      }),
    );
  }
  function account(address: Address) {
    const a = svm.getAccount(address);
    if (!a.exists) throw new Error("MissingAccount");
    return a.data;
  }
  return { svm, server, ana, ben, priceSigner, vaultTreasury, roomId, common, run, pay, account };
}

/** A Battle with both $25 Packs paid for and each Card in its Slot. Nothing has a value yet. */
export async function paidBattle() {
  const vm = await roomVm();
  const { svm, server, ana, ben, priceSigner, roomId, common, run, pay, account } = vm;
  const { room, firstSlot, secondSlot } = common;
  const seat = async (player: typeof ana, mint: Address) => ({
    ...common,
    player,
    playerUsdc: await usdcAccountOf(player.address),
    mint,
  });
  const pack = { code: input.machine, price: 25n * USDC };
  await run(sdk.getOpenBattleInstruction({ ...(await seat(ana, key(12))), roomId, pack }));
  await send(svm, server, [
    getSetComputeUnitLimitInstruction({ units: 400000 }),
    sdk.getJoinBattleInstruction(await seat(ben, key(13))),
  ]);
  const memos = [
    input.payMemo,
    input.payMemo.replace(/^cc-.{36}/, "cc-1b7a0c52-6a1e-4b0f-9d3c-2f64a8e0b915"),
  ] as const;
  await pay(0, memos[0]);
  await pay(1, memos[1]);
  const slots = [firstSlot, secondSlot] as const;
  const cards = slots.map((slot, i) => addCard(svm, slot, key(50 + i)));
  /** The price the Vault signs for the Card out of Slot `index`'s Pack. It has run out already, which does not matter. */
  const quote = (index: sdk.SlotIndex, price: bigint) =>
    testQuote(
      priceSigner.keyPair,
      slots[index],
      cards[index].card,
      price,
      1n,
      4242n,
      undefined,
      undefined,
      `${memos[index].slice(0, 39)}:buyback`,
    );
  const read = () => sdk.decodeRoom(account(room));
  return { ...vm, slots, cards, quote, read };
}
