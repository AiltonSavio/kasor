import {
  AccountRole,
  type Address,
  address,
  decompileTransactionMessage,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Instruction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { composePackPayment, issuedPayment, paymentIn, sameInstruction } from "../src/lib/composedPayment";
import { TransactionTooLarge } from "../src/lib/txs";
import older from "./fixtures/pack-tx-e1.json";
import captured from "./fixtures/pack-tx-versioned-memo.json";

const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"));
const PLAYER = address(captured.wallet);
const USDC = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
const SWAP_PROGRAM = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const PLAYER_USDC = address("7orbrzQYPvvMfdKP8ffWfnoZahaDEsaeaWechDjqEKaP");
const TABLE = address("jg9YrwYVak6zGAuNiM5cvZnhgFe4jDpGFUXR3UDa2Mi");

/** Made-up accounts of a swap's route: distinct addresses, each the 32 bytes of one number. */
const routeAccount = (n: number) =>
  getAddressDecoder().decode(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? n + 1 : 7)));

function swapOf(accounts: Address[]): Instruction {
  return {
    programAddress: SWAP_PROGRAM,
    accounts: [
      { address: PLAYER, role: AccountRole.WRITABLE_SIGNER },
      { address: PLAYER_USDC, role: AccountRole.WRITABLE },
      { address: USDC, role: AccountRole.READONLY },
      ...accounts.map((a) => ({ address: a, role: AccountRole.WRITABLE })),
    ],
    data: Uint8Array.from({ length: 40 }, (_, i) => i),
  };
}

const compose = (front: Instruction[], lookupTables: Record<Address, Address[]> = {}) =>
  composePackPayment({
    issued: bytes(captured.transaction),
    player: PLAYER,
    front,
    computeUnits: 150_000,
    unitPrice: 1000n,
    lookupTables,
  });

describe("one transaction that swaps and then pays for the Pack", () => {
  // The vault's own payment stops being valid with its blockhash; the composed one must not land later than it could.
  it("takes the issued payment's blockhash, so it expires when the vault's own payment would", () => {
    const issued = bytes(captured.transaction);
    const built = paymentIn(compose([swapOf([routeAccount(1)])]));
    expect(issuedPayment(issued).blockhash).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    expect(built.ok && built.blockhash).toBe(issuedPayment(issued).blockhash);
  });

  it("reads the memo and the transfer out of the payment Collector Crypt issued", () => {
    const issued = issuedPayment(bytes(captured.transaction));
    expect(Buffer.from(issued.memo.data as Uint8Array).toString()).toBe(captured.payMemo);
    expect(issued.memo.accounts ?? []).toEqual([]);
    expect(issued.transfer.accounts?.map((a) => a.address)).toEqual([
      PLAYER_USDC,
      USDC,
      captured.treasury,
      captured.wallet,
      captured.wallet,
    ]);
    // transferChecked of 25 USDC at six decimals
    expect(Buffer.from(issued.transfer.data as Uint8Array).toString("hex")).toBe("0c40787d010000000006");
    expect(issued.player).toBe(captured.wallet);
  });

  it("keeps Collector Crypt's memo and transfer byte for byte, in their order, as the last two instructions", () => {
    const issued = issuedPayment(bytes(captured.transaction));
    const built = paymentIn(compose([swapOf([routeAccount(1), routeAccount(2)])]));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.feePayer).toBe(captured.wallet);
    expect(built.signers).toEqual([captured.wallet]);
    expect(built.version).toBe(0);
    expect(built.memo).toEqual(issued.memo);
    expect(built.transfer.data).toEqual(issued.transfer.data);
    expect(built.transfer.accounts?.map((a) => a.address)).toEqual(
      issued.transfer.accounts?.map((a) => a.address),
    );
    // the vault's account and the Player's are written, the mint only read, and the Player signs
    expect(built.transfer.accounts?.map((a) => a.role)).toEqual([
      AccountRole.WRITABLE,
      AccountRole.READONLY,
      AccountRole.WRITABLE,
      AccountRole.WRITABLE_SIGNER,
      AccountRole.WRITABLE_SIGNER,
    ]);
    expect(sameInstruction(issued.transfer, built.transfer, captured.wallet)).toBe(true);
    expect(built.programs.slice(-2)).toEqual([issued.memo.programAddress, issued.transfer.programAddress]);
    expect(built.programs).toContain(SWAP_PROGRAM);
    expect(built.programs.indexOf(SWAP_PROGRAM)).toBeLessThan(built.programs.length - 2);
  });

  // Found by the other-lab review, 2026-12-18: the payment's accounts were filtered out of each table, which moved every
  // later entry down, so the chain would have handed the swap other accounts than the ones it named.
  it("points each of the swap's accounts at its real place in the table, whatever the table holds before it", () => {
    const route = [routeAccount(1), routeAccount(2), routeAccount(3)];
    const onChain = {
      [TABLE]: [
        USDC,
        routeAccount(1),
        address(captured.treasury),
        routeAccount(2),
        PLAYER_USDC,
        routeAccount(3),
      ],
    };
    const { messageBytes } = getTransactionDecoder().decode(compose([swapOf(route)], onChain));
    const compiled = getCompiledTransactionMessageDecoder().decode(messageBytes);
    const read = decompileTransactionMessage(compiled, { addressesByLookupTableAddress: onChain });
    const swap = read.instructions.find((ix) => ix.programAddress === SWAP_PROGRAM);
    expect(swap?.accounts?.map((a) => a.address)).toEqual(swapOf(route).accounts?.map((a) => a.address));
    expect(read.instructions.at(-1)?.accounts?.map((a) => a.address)).toEqual([
      PLAYER_USDC,
      USDC,
      captured.treasury,
      captured.wallet,
      captured.wallet,
    ]);
  });

  it("keeps the swap's heap request and replaces only its unit limit and price", () => {
    const budget = address("ComputeBudget111111111111111111111111111111");
    const heap: Instruction = { programAddress: budget, data: Uint8Array.from([1, 0, 0, 4, 0]) };
    const limit: Instruction = { programAddress: budget, data: Uint8Array.from([2, 1, 0, 0, 0]) };
    const price: Instruction = { programAddress: budget, data: Uint8Array.from([3, 9, 0, 0, 0, 0, 0, 0, 0]) };
    const { messageBytes } = getTransactionDecoder().decode(
      compose([heap, limit, price, swapOf([routeAccount(1)])]),
    );
    const read = decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(messageBytes));
    const tags = read.instructions.filter((ix) => ix.programAddress === budget).map((ix) => ix.data?.[0]);
    expect(tags).toEqual([2, 3, 1]);
  });

  // Ticket 354 saw a real swap use every unit Jupiter had measured for it and fail: alone that costs a fee, here it
  // would also fail the Pack.
  it("gives the swap a quarter more compute than it was measured at, and the payment its own", () => {
    const { messageBytes } = getTransactionDecoder().decode(compose([swapOf([routeAccount(1)])]));
    const read = decompileTransactionMessage(getCompiledTransactionMessageDecoder().decode(messageBytes));
    const limit = read.instructions[0]?.data as Uint8Array;
    expect(limit[0]).toBe(2);
    expect(new DataView(limit.buffer, limit.byteOffset).getUint32(1, true)).toBe(150_000 * 1.25 + 60_000);
  });

  it("refuses a swap that would lock more than 64 accounts, though its bytes fit", () => {
    const route = Array.from({ length: 62 }, (_, n) => routeAccount(n + 1));
    expect(() => compose([swapOf(route)], { [TABLE]: route })).toThrow(TransactionTooLarge);
  });

  it("keeps the payment's accounts in the transaction itself when a swap's table also holds them", () => {
    const route = [routeAccount(1), routeAccount(2), routeAccount(3)];
    const table = { [TABLE]: [USDC, address(captured.treasury), PLAYER_USDC, ...route] };
    const built = paymentIn(compose([swapOf(route)], table));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.lookedUp).toBe(route.length);
    expect(
      sameInstruction(issuedPayment(bytes(captured.transaction)).transfer, built.transfer, captured.wallet),
    ).toBe(true);
  });

  it("tells a transfer that differs in one byte, one account or one signer from the issued one", () => {
    const { transfer } = issuedPayment(bytes(captured.transaction));
    const accounts = transfer.accounts ?? [];
    const data = Uint8Array.from(transfer.data ?? []);
    data[1] = (data[1] as number) + 1;
    expect(sameInstruction(transfer, { ...transfer, data }, captured.wallet)).toBe(false);
    const elsewhere = accounts.map((a, i) => (i === 2 ? { ...a, address: PLAYER_USDC } : a));
    expect(sameInstruction(transfer, { ...transfer, accounts: elsewhere }, captured.wallet)).toBe(false);
    const unsigned = accounts.map((a, i) => (i === 3 ? { ...a, role: AccountRole.WRITABLE } : a));
    expect(sameInstruction(transfer, { ...transfer, accounts: unsigned }, captured.wallet)).toBe(false);
    expect(sameInstruction(transfer, { ...transfer, accounts: accounts.slice(0, 4) }, captured.wallet)).toBe(
      false,
    );
  });

  it("reads an older Pack payment, whose memo carries no version, the same way", () => {
    const pack = older.packs[0] as (typeof older.packs)[number];
    const issued = issuedPayment(bytes(pack.transaction));
    expect(Buffer.from(issued.memo.data as Uint8Array).toString()).toBe(`${pack.memo}:open`);
    expect(issued.transfer.accounts?.[2]?.address).toBe(older.treasury);
  });

  it("refuses to build past Solana's size limit, so the caller can fall back to two approvals", () => {
    const route = Array.from({ length: 30 }, (_, i) => routeAccount(i));
    expect(() => compose([swapOf(route)])).toThrow(TransactionTooLarge);
    // the same route fits once its accounts come from a lookup table
    expect(paymentIn(compose([swapOf(route)], { [TABLE]: route })).ok).toBe(true);
  });

  it("refuses a payment issued for another wallet", () => {
    expect(() =>
      composePackPayment({
        issued: bytes(captured.transaction),
        player: address(older.wallet),
        front: [],
        computeUnits: 0,
        unitPrice: 0n,
        lookupTables: {},
      }),
    ).toThrow(/another wallet/);
  });
});
