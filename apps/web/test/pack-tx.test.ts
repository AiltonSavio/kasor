import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getTransactionEncoder,
  type Instruction,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { describe, expect, it } from "vitest";
import {
  checkIssuedPack,
  checkPackMessage,
  type PackTemplate,
  signaturesVerify,
} from "@/server/purchases/packTx";
import captured from "./fixtures/pack-tx-e1.json";

const MINT = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
const DEVNET: PackTemplate = { feePayer: captured.feePayer, usdcMint: MINT, treasuries: [captured.treasury] };
const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"));
const first = captured.packs[0] as (typeof captured.packs)[number];

describe("the pack transactions Collector Crypt really returned (E1)", () => {
  it.each(captured.packs)("accepts the captured $packType pack as issued", async (pack) => {
    const result = await checkIssuedPack(bytes(pack.transaction), pack.memo, DEVNET, {
      player: captured.wallet,
      price: captured.price,
    });
    expect(result).toMatchObject({
      ok: true,
      memo: pack.memo,
      signature: pack.signature,
      blockhash: pack.blockhash,
      amount: 50_000_000,
      mint: MINT,
      destination: captured.treasury,
      player: captured.wallet,
      playerSigned: false,
    });
    if (result.ok) expect(result.messageHash).toMatch(/^[0-9a-f]{64}$/);
  });

  const refusals: [
    string,
    Partial<PackTemplate>,
    { player?: string; price?: number; memo?: string },
    RegExp,
  ][] = [
    ["another fee payer", { feePayer: "GachaNgyXTU3zFogQ8Z5jR2BLXs8215X2AtEH18VxJq3" }, {}, /fee payer/],
    ["another mint", { usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }, {}, /mint|account/],
    [
      "a treasury not on the list",
      { treasuries: ["D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk"] },
      {},
      /treasury/,
    ],
    ["an empty treasury list (mainnet before ticket 16)", { treasuries: [] }, {}, /treasury/],
    ["another price", {}, { price: 25_000_000 }, /amount/],
    ["another Player", {}, { player: "6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8" }, /signer|Player/],
    ["a memo that is not the answer's", {}, { memo: "cc-00000000-0000-4000-8000-000000000000" }, /memo/],
  ];
  it.each(refusals)("refuses %s", async (_name, template, expected, reason) => {
    const result = await checkIssuedPack(
      bytes(first.transaction),
      expected.memo ?? first.memo,
      { ...DEVNET, ...template },
      { player: expected.player ?? captured.wallet, price: expected.price ?? captured.price },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
  });

  it("refuses a message changed after Collector Crypt signed it", async () => {
    const changed = bytes(first.transaction);
    const at = Buffer.from(changed).indexOf(Buffer.from(":open"));
    changed[at - 1] = changed[at - 1] === 0x61 ? 0x62 : 0x61;
    const memo = `${first.memo.slice(0, -1)}${String.fromCharCode(changed[at - 1] as number)}`;
    const result = await checkIssuedPack(changed, memo, DEVNET, {
      player: captured.wallet,
      price: captured.price,
    });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toMatch(/signature/);
  });

  it("refuses a pack with Collector Crypt's signature missing", async () => {
    const unsigned = bytes(first.transaction);
    unsigned.fill(0, 1, 65);
    const result = await checkIssuedPack(unsigned, first.memo, DEVNET, {
      player: captured.wallet,
      price: captured.price,
    });
    expect(result).toMatchObject({ ok: false });
  });

  it("says the captured pack is not yet fully signed", () => {
    expect(signaturesVerify(bytes(first.transaction))).toBe(false);
  });
});

const COMPUTE = address("ComputeBudget111111111111111111111111111111");
const MEMO = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const SYSTEM = address("11111111111111111111111111111111");
const TREASURY = address(captured.treasury);
const MEMO_TEXT = "cc-11111111-2222-4333-8444-555555555555";

async function built(
  options: {
    version?: 0 | "legacy";
    change?: (ixs: Instruction[]) => Instruction[];
    playerSigns?: boolean;
    amount?: bigint;
    /** What follows the memo's id: `:open`, as captured, unless a test says otherwise. */
    memoEnd?: string;
  } = {},
) {
  const feePayer = await generateKeyPairSigner();
  const player = await generateKeyPairSigner();
  const [source] = await findAssociatedTokenPda({
    owner: player.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: address(MINT),
  });
  const transfer = new Uint8Array(10);
  transfer[0] = 12;
  new DataView(transfer.buffer).setBigUint64(1, options.amount ?? 50_000_000n, true);
  transfer[9] = 6;
  const account = (a: Address, role: AccountRole) => ({ address: a, role });
  const base: Instruction[] = [
    { programAddress: COMPUTE, data: Uint8Array.from([2, 0x80, 0x38, 1, 0]) },
    { programAddress: MEMO, data: new TextEncoder().encode(`${MEMO_TEXT}${options.memoEnd ?? ":open"}`) },
    {
      programAddress: TOKEN_PROGRAM_ADDRESS,
      data: transfer,
      accounts: [
        account(source, AccountRole.WRITABLE),
        account(address(MINT), AccountRole.READONLY),
        account(TREASURY, AccountRole.WRITABLE),
        account(player.address, AccountRole.READONLY_SIGNER),
        account(player.address, AccountRole.READONLY_SIGNER),
      ],
    },
    { programAddress: COMPUTE, data: Uint8Array.from([3, 0x20, 0x4e, 0, 0, 0, 0, 0, 0]) },
  ];
  const message = pipe(
    createTransactionMessage({ version: options.version ?? "legacy" }),
    (m) => setTransactionMessageFeePayer(feePayer.address, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: "3oEXRJPtoJbfxHgPPx7A1XAH38auGd7GdE2spxMprhNr" as never, lastValidBlockHeight: 1n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(options.change ? options.change(base) : base, m),
  );
  const signers = options.playerSigns ? [feePayer.keyPair, player.keyPair] : [feePayer.keyPair];
  const signed = await partiallySignTransaction(signers, compileTransaction(message));
  const template: PackTemplate = {
    feePayer: feePayer.address,
    usdcMint: MINT,
    treasuries: [captured.treasury],
  };
  return {
    bytes: new Uint8Array(getTransactionEncoder().encode(signed)),
    template,
    player: player.address as string,
  };
}

describe("shapes the API never returned", () => {
  it("accepts a transaction built the same way (the builder is faithful)", async () => {
    const t = await built();
    const result = await checkIssuedPack(t.bytes, MEMO_TEXT, t.template, {
      player: t.player,
      price: 50_000_000,
    });
    expect(result).toMatchObject({ ok: true, memo: MEMO_TEXT, playerSigned: false });
  });

  it("takes the memo Collector Crypt's devnet writes since December 2026, a version after :open", async () => {
    // Read from a devnet generatePack answer on 2026-12-11; the answer's own memo is still the bare id.
    const t = await built({
      memoEnd: ":open:v22142:cd6d5e9eabf49f6e52a251bab5e098ac5ae590591c46144ac41eee89b62eb510c",
    });
    const result = await checkIssuedPack(t.bytes, MEMO_TEXT, t.template, {
      player: t.player,
      price: 50_000_000,
    });
    expect(result).toMatchObject({ ok: true, memo: MEMO_TEXT });
  });

  it.each([
    ":open:",
    ":open:v1",
    ":open:v22142:",
    ":open:x22142:cd6d",
    ":open:v22142:CD6D",
    ":open:v22142:cd6d:open",
  ])("refuses a memo whose words after :open are not a version and a hash: %s", async (memoEnd) => {
    const t = await built({ memoEnd });
    const result = await checkIssuedPack(t.bytes, MEMO_TEXT, t.template, {
      player: t.player,
      price: 50_000_000,
    });
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/memo/) });
  });

  it("takes any price in the same shape", async () => {
    const t = await built({ amount: 250_000_000n });
    const result = await checkIssuedPack(t.bytes, MEMO_TEXT, t.template, {
      player: t.player,
      price: 250_000_000,
    });
    expect(result).toMatchObject({ ok: true, amount: 250_000_000 });
  });

  const shapes: [string, Parameters<typeof built>[0], RegExp][] = [
    ["a v0 message", { version: 0 }, /legacy/],
    [
      "an extra instruction",
      { change: (ixs) => [...ixs, { programAddress: MEMO, data: new TextEncoder().encode("extra") }] },
      /instructions/,
    ],
    [
      "a System instruction first (a durable nonce)",
      { change: (ixs) => [{ programAddress: SYSTEM, data: Uint8Array.from([4, 0, 0, 0]) }, ...ixs.slice(1)] },
      /instructions|program/,
    ],
    ["no memo", { change: (ixs) => [ixs[0], ixs[0], ixs[2], ixs[3]] as Instruction[] }, /program|memo/],
    [
      "a memo for another purpose",
      {
        change: (ixs) =>
          [
            ixs[0],
            { programAddress: MEMO, data: new TextEncoder().encode(`${MEMO_TEXT}:send`) },
            ixs[2],
            ixs[3],
          ] as Instruction[],
      },
      /memo/,
    ],
    [
      "a transfer that is not transferChecked",
      {
        change: (ixs) =>
          [
            ixs[0],
            ixs[1],
            { ...ixs[2], data: Uint8Array.from([3, 0, 0, 0, 0, 0, 0, 0, 0]) },
            ixs[3],
          ] as Instruction[],
      },
      /transfer/,
    ],
  ];
  it.each(shapes)("refuses %s", async (_name, options, reason) => {
    const t = await built(options);
    const result = await checkIssuedPack(t.bytes, MEMO_TEXT, t.template, {
      player: t.player,
      price: 50_000_000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
  });

  it("S18: refuses a pack whose compute budget instructions are not the two a pack carries", async () => {
    const t = await built({
      change: (ixs) =>
        [{ ...ixs[0], data: Uint8Array.from([1, 0, 0, 0, 0]) }, ixs[1], ixs[2], ixs[3]] as Instruction[],
    });
    const result = await checkIssuedPack(t.bytes, MEMO_TEXT, t.template, {
      player: t.player,
      price: 50_000_000,
    });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.reason).toMatch(/compute budget/);
  });

  it("refuses to hand out a pack the Player has already signed", async () => {
    const t = await built({ playerSigns: true });
    const result = await checkIssuedPack(t.bytes, MEMO_TEXT, t.template, {
      player: t.player,
      price: 50_000_000,
    });
    expect(result.ok).toBe(false);
  });

  it("reads a fully signed pack as a landed payment would be read, memo from the message itself", async () => {
    const t = await built({ playerSigns: true });
    expect(signaturesVerify(t.bytes)).toBe(true);
    const result = await checkPackMessage(t.bytes, t.template);
    expect(result).toMatchObject({
      ok: true,
      memo: MEMO_TEXT,
      player: t.player,
      playerSigned: true,
      amount: 50_000_000,
    });
  });

  it("does not verify a signed pack whose Player signature is for other bytes", async () => {
    const t = await built({ playerSigns: true });
    t.bytes[1 + 64 + 5] ^= 0xff;
    expect(signaturesVerify(t.bytes)).toBe(false);
  });
});
