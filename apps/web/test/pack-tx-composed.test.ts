import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  decompileTransactionMessage,
  generateKeyPairSigner,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { composePackPayment, paymentIn, tablesNamedIn } from "../src/lib/composedPayment";
import {
  checkComposedMessage,
  checkComposedPack,
  checkPackMessage,
  messageHashOf,
} from "../src/server/purchases/packTx";
import {
  BLOCKHASH,
  DEVNET_TREASURY,
  DEVNET_USDC,
  type IssuedPack,
  issuedPack,
  signedBy,
} from "./support/issuedPack";

const SWAP_PROGRAM = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

const swap = (pack: IssuedPack): Instruction => ({
  programAddress: SWAP_PROGRAM,
  accounts: [
    { address: pack.player.address, role: AccountRole.WRITABLE_SIGNER },
    { address: pack.source, role: AccountRole.WRITABLE },
    { address: DEVNET_USDC, role: AccountRole.READONLY },
  ],
  data: Uint8Array.from([1, 2, 3]),
});

const composed = (pack: IssuedPack, front: Instruction[] = [swap(pack)], issued = pack.bytes) =>
  composePackPayment({
    issued,
    player: pack.player.address,
    front,
    computeUnits: 100_000,
    unitPrice: 1000n,
    lookupTables: {},
  });

const TABLE = address("jg9YrwYVak6zGAuNiM5cvZnhgFe4jDpGFUXR3UDa2Mi");

/** A wallet's recompile, as Seed Vault's: every account a table lists is loaded from it, the payment's own included. */
async function recompiled(pack: IssuedPack, entries: string[]) {
  const transaction = getTransactionDecoder().decode(composed(pack));
  const message = decompileTransactionMessage(
    getCompiledTransactionMessageDecoder().decode(transaction.messageBytes),
  );
  const compressed = compressTransactionMessageUsingAddressLookupTables(message as never, {
    [TABLE]: entries.map((a) => address(a)),
  });
  return signedBy(new Uint8Array(getTransactionEncoder().encode(compileTransaction(compressed as never))), [
    pack.player,
  ]);
}

/** The payment's accounts a table may list: every one but the Player, who signs. */
function paymentAccounts(pack: IssuedPack): string[] {
  const found = paymentIn(composed(pack));
  if (!found.ok) throw new Error(found.reason);
  return (found.transfer.accounts ?? []).map((a) => a.address).filter((a) => a !== pack.player.address);
}

describe("a Pack payment a wallet recompiled through a lookup table", () => {
  it("is read through the table it names, by the same rule as one written out", async () => {
    const pack = await issuedPack();
    const entries = [SWAP_PROGRAM, ...paymentAccounts(pack)];
    const signed = await recompiled(pack, entries);
    const found = paymentIn(signed);
    expect(found).toMatchObject({ ok: false, check: "looked-up" });
    expect(tablesNamedIn(signed)).toEqual([TABLE]);
    const result = checkComposedPack(signed, pack.bytes, { [TABLE]: entries });
    expect(result).toMatchObject({ ok: true, blockhash: BLOCKHASH, messageHash: messageHashOf(signed) });
  });

  it("reads writable loads before read-only ones across two tables, as the chain does", async () => {
    const pack = await issuedPack();
    const [source, mint, treasury] = paymentAccounts(pack);
    const SECOND = address("DBo1Mf4xMC64DGE4vWqRXTanJjtaD8hz191LexrFNU5H");
    // the first table lends only the read-only mint, the second the two writable accounts
    const tables = { [TABLE]: [mint as string], [SECOND]: [source as string, treasury as string] };
    const transaction = getTransactionDecoder().decode(composed(pack));
    const message = decompileTransactionMessage(
      getCompiledTransactionMessageDecoder().decode(transaction.messageBytes),
    );
    const compressed = compressTransactionMessageUsingAddressLookupTables(message as never, {
      [TABLE]: [address(mint as string)],
      [SECOND]: [address(source as string), address(treasury as string)],
    });
    const signed = await signedBy(
      new Uint8Array(getTransactionEncoder().encode(compileTransaction(compressed as never))),
      [pack.player],
    );
    expect(tablesNamedIn(signed).toSorted()).toEqual([TABLE, SECOND].toSorted());
    expect(checkComposedPack(signed, pack.bytes, tables)).toMatchObject({ ok: true });
  });

  it("refuses it when the table read names another account at the place the transfer loads", async () => {
    const pack = await issuedPack();
    const entries = [SWAP_PROGRAM, ...paymentAccounts(pack)];
    const signed = await recompiled(pack, entries);
    const other = (await generateKeyPairSigner()).address;
    expect(
      checkComposedPack(signed, pack.bytes, { [TABLE]: entries.map((a) => (a === DEVNET_USDC ? other : a)) }),
    ).toMatchObject({ ok: false, check: "transfer" });
  });

  it("refuses it when the table read is shorter than the place the transfer loads", async () => {
    const pack = await issuedPack();
    const entries = [SWAP_PROGRAM, ...paymentAccounts(pack)];
    const signed = await recompiled(pack, entries);
    expect(checkComposedPack(signed, pack.bytes, { [TABLE]: entries.slice(0, 1) })).toMatchObject({
      ok: false,
      check: "looked-up",
    });
  });
});

describe("a Pack payment Kasor composed, as the server reads it", () => {
  it("accepts the Player's signed transaction that ends with the issued memo and transfer", async () => {
    const pack = await issuedPack();
    const signed = await signedBy(composed(pack), [pack.player]);
    const result = checkComposedPack(signed, pack.bytes);
    expect(result).toMatchObject({ ok: true, blockhash: BLOCKHASH, messageHash: messageHashOf(signed) });
    if (result.ok) expect(result.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
  });

  it("is not mistaken for the vault's own payment", async () => {
    const pack = await issuedPack();
    const signed = await signedBy(composed(pack), [pack.player]);
    const template = { feePayer: pack.vault.address, usdcMint: DEVNET_USDC, treasuries: [DEVNET_TREASURY] };
    expect(await checkPackMessage(signed, template)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/not a legacy message/),
    });
  });

  it("refuses it before the Player has signed", async () => {
    const pack = await issuedPack();
    const result = checkComposedPack(composed(pack), pack.bytes);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/signature/) });
  });

  it("refuses a transaction another wallet signed and pays the fee for", async () => {
    const pack = await issuedPack();
    const other = await issuedPack({ memo: pack.memo });
    const signed = await signedBy(composed(other), [other.player]);
    const result = checkComposedPack(signed, pack.bytes);
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/Player/) });
  });

  it("refuses the payment of another Pack, and a payment of another amount", async () => {
    const player = await generateKeyPairSigner();
    const pack = await issuedPack({ player });
    const another = await issuedPack({ player, memo: "cc-99999999-2222-4333-8444-555555555555" });
    const cheaper = await issuedPack({ player, amount: 1n });
    for (const [wrong, reason] of [
      [another, /memo/],
      [cheaper, /transfer/],
    ] as const) {
      const signed = await signedBy(composed(pack, undefined, wrong.bytes), [player]);
      expect(checkComposedPack(signed, pack.bytes)).toMatchObject({
        ok: false,
        reason: expect.stringMatching(reason),
      });
    }
  });

  it("refuses a second memo anywhere in the transaction", async () => {
    const pack = await issuedPack();
    const second: Instruction = {
      programAddress: MEMO,
      data: new TextEncoder().encode("cc-99999999-2222-4333-8444-555555555555:open"),
    };
    const signed = await signedBy(composed(pack, [second, swap(pack)]), [pack.player]);
    expect(checkComposedPack(signed, pack.bytes)).toMatchObject({
      ok: false,
      check: "second-memo",
      reason: expect.stringMatching(/second memo/),
    });
  });

  it("refuses the vault's own payment handed in as a composed one", async () => {
    const pack = await issuedPack();
    const signed = await signedBy(pack.bytes, [pack.player]);
    // the vault pays its own payment's fee
    expect(checkComposedPack(signed, pack.bytes)).toMatchObject({
      ok: false,
      check: "signers",
      reason: expect.stringMatching(/only signer and fee payer/),
    });
  });

  it("refuses a second memo written through the memo program's first version", async () => {
    const pack = await issuedPack();
    const second: Instruction = {
      programAddress: address("Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo"),
      data: new TextEncoder().encode("cc-99999999-2222-4333-8444-555555555555:open"),
    };
    const signed = await signedBy(composed(pack, [second, swap(pack)]), [pack.player]);
    expect(checkComposedPack(signed, pack.bytes)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/second memo/),
    });
  });

  it("accepts instructions a wallet adds after the payment: they cannot change what it pays", async () => {
    const pack = await issuedPack();
    const guarded = await signedBy(withInstructionAfter(composed(pack), pack), [pack.player]);
    expect(checkComposedPack(guarded, pack.bytes)).toMatchObject({ ok: true });
  });

  // A Seed Vault wallet appends three Lighthouse assertions and raises the unit limit before it signs (seen on a sale,
  // 2026-12-18): the payment is then another message than the one built, and still the Pack's payment.
  it("accepts a payment its wallet raised the unit limit of and appended guard assertions to", async () => {
    const pack = await issuedPack();
    const built = decompileTransactionMessage(
      getCompiledTransactionMessageDecoder().decode(
        getTransactionDecoder().decode(composed(pack)).messageBytes,
      ),
    );
    const lighthouse = address("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
    const assertion = (tag: number): Instruction => ({
      programAddress: lighthouse,
      accounts: [{ address: pack.source, role: AccountRole.READONLY }],
      data: Uint8Array.from([tag, 0, 1, 2]),
    });
    const [limit, ...rest] = built.instructions;
    expect(limit?.data?.[0]).toBe(2);
    const raised: Instruction = {
      programAddress: address("ComputeBudget111111111111111111111111111111"),
      data: Uint8Array.from([2, 0x40, 0x0d, 0x03, 0]),
    };
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(pack.player.address, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash({ blockhash: BLOCKHASH, lastValidBlockHeight: 0n }, m),
      (m) =>
        appendTransactionMessageInstructions([raised, ...rest, assertion(4), assertion(5), assertion(13)], m),
    );
    const guarded = await signedBy(
      new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))),
      [pack.player],
    );
    expect(checkComposedPack(guarded, pack.bytes)).toMatchObject({
      ok: true,
      messageHash: messageHashOf(guarded),
    });
  });

  it("refuses a payment whose blockhash is not the issued payment's: it could land after the vault's own expired", async () => {
    const pack = await issuedPack();
    const found = paymentIn(composed(pack));
    if (!found.ok) throw new Error(found.reason);
    const later = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(pack.player.address, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: "7dTrzw6Wk6LqbFA6g6xRCqEDYa8rDtUyXtBXPVuZTaLb" as never, lastValidBlockHeight: 0n },
          m,
        ),
      (m) => appendTransactionMessageInstructions([swap(pack), found.memo, found.transfer], m),
    );
    const signed = await signedBy(new Uint8Array(getTransactionEncoder().encode(compileTransaction(later))), [
      pack.player,
    ]);
    expect(checkComposedPack(signed, pack.bytes)).toEqual({
      ok: false,
      check: "blockhash",
      reason: "the payment's blockhash is not the issued payment's",
    });
  });

  it("tells a second signer apart from a fee paid by another account", async () => {
    const pack = await issuedPack();
    const found = paymentIn(composed(pack));
    if (!found.ok) throw new Error(found.reason);
    const other = await generateKeyPairSigner();
    const cosigned = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(pack.player.address, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: found.blockhash as never, lastValidBlockHeight: 0n },
          m,
        ),
      (m) =>
        appendTransactionMessageInstructions(
          [
            {
              ...swap(pack),
              accounts: [
                ...(swap(pack).accounts ?? []),
                { address: other.address, role: AccountRole.READONLY_SIGNER },
              ],
            },
            found.memo,
            found.transfer,
          ],
          m,
        ),
    );
    const signed = await signedBy(
      new Uint8Array(getTransactionEncoder().encode(compileTransaction(cosigned))),
      [pack.player, other],
    );
    expect(checkComposedPack(signed, pack.bytes)).toMatchObject({ ok: false, check: "extra-signer" });
  });

  it("refuses a memo whose transfer does not come straight after it", async () => {
    const pack = await issuedPack();
    const apart = await signedBy(withInstructionAfter(composed(pack), pack, 1), [pack.player]);
    expect(checkComposedPack(apart, pack.bytes)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/no memo followed by a token transfer/),
    });
  });

  it("refuses a message that marks its fee payer read-only, which the chain would never land", async () => {
    const pack = await issuedPack();
    const bytes = composed(pack);
    // one signature slot of 65 bytes, the version byte, the signer count, then the read-only signer count
    expect(bytes[67]).toBe(0);
    bytes[67] = 1;
    const signed = await signedBy(bytes, [pack.player]);
    expect(checkComposedPack(signed, pack.bytes)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/fee payer/),
    });
  });

  it("reads a landed composed payment with no issued payment beside it, for the operator's adopt", async () => {
    const pack = await issuedPack();
    const signed = await signedBy(composed(pack), [pack.player]);
    const template = { feePayer: pack.vault.address, usdcMint: DEVNET_USDC, treasuries: [DEVNET_TREASURY] };
    expect(await checkComposedMessage(signed, template)).toMatchObject({
      ok: true,
      memo: pack.memo,
      amount: 25_000_000,
      mint: DEVNET_USDC,
      destination: DEVNET_TREASURY,
      player: pack.player.address,
      playerSigned: true,
    });
    expect(await checkComposedMessage(signed, { ...template, treasuries: [] })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/treasury/),
    });
    expect(await checkComposedMessage(composed(pack), template)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/signature/),
    });
  });
});

/** The same transaction with the swap's instruction once more, after the payment or (`before`) inside the pair. */
function withInstructionAfter(bytes: Uint8Array, pack: IssuedPack, before = 0): Uint8Array {
  const found = paymentIn(bytes);
  if (!found.ok) throw new Error(found.reason);
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(pack.player.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: BLOCKHASH, lastValidBlockHeight: 0n }, m),
    (m) =>
      appendTransactionMessageInstructions(
        before
          ? [swap(pack), found.memo, swap(pack), found.transfer]
          : [swap(pack), found.memo, found.transfer, swap(pack)],
        m,
      ),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}
