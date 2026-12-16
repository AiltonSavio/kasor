import {
  type ExpectedDraw,
  findClaimTokenAddress,
  findPoolTokenAddress,
  getDrawInstructionDataDecoder,
  getDrawInstructions,
  KASOR_PROGRAM_ADDRESS,
  verifyDrawTransaction,
} from "@kasor/sdk";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  getBase64Encoder,
  getTransactionDecoder,
  type Instruction,
  type KeyPairSigner,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  verifySignature,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  type AttestDeps,
  type AttestOutcome,
  type AttestRequest,
  attestDraw,
  createAttestor,
} from "../src/attestor";
import { expectedQuote, parseQuote } from "../src/quote";
import { decodeV0Message, resolveAccounts } from "../src/transaction";
import {
  ata,
  CARD,
  COLLECTION,
  CUSTODY,
  collectionAccount,
  fakeCc,
  fakeChain,
  loanAddress,
  lookupTableFor,
  NOW,
  OPEN_GATES,
  POLICY,
  quoteWithMemo,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  USDC_MINT,
  world,
} from "./support";

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const ED25519 = "Ed25519SigVerify111111111111111111111111111";

async function setup(options: Parameters<typeof world>[0] = {}, window = REAL_WINDOW_END) {
  const w = await world(options);
  let signs = 0;
  const attestor: KeyPairSigner = {
    ...w.attestor,
    signTransactions: async (...args: Parameters<KeyPairSigner["signTransactions"]>) => {
      signs++;
      return w.attestor.signTransactions(...args);
    },
  };
  const cc = fakeCc({ kind: "window", windowEnd: window, price: REAL_PRICE });
  const deps: AttestDeps = { attestor, chain: fakeChain(w.state), cc, now: () => NOW, ...OPEN_GATES };
  const request: AttestRequest = {
    card: CARD,
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote: REAL_QUOTE,
  };
  return { ...w, deps, cc, request, signs: () => signs, realAttestor: w.attestor };
}

function refused(outcome: AttestOutcome, reason: string) {
  expect(outcome).toMatchObject({ ok: false, kind: "refused", reason });
}

function decodeWire(wire: string) {
  return getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(wire)));
}

function decode(wire: string) {
  const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(wire)));
  const message = decodeV0Message(tx.messageBytes);
  return { tx, message };
}

describe("the transaction the Attestor builds", () => {
  it("has the Player as fee payer, three instructions, and the Attestor's signature only", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason}`);
    const { tx, message } = decode(outcome.transaction);

    expect(message.staticAccounts[0]).toBe(t.player.address);
    expect(message.header.numSignerAccounts).toBe(2);
    expect(Object.keys(tx.signatures).sort()).toEqual([t.player.address, t.attestor.address].sort());
    expect(tx.signatures[t.player.address]).toBeNull();
    const signature = tx.signatures[t.attestor.address];
    expect(signature).toBeTruthy();
    expect(await verifySignature(t.realAttestor.keyPair.publicKey, signature as never, tx.messageBytes)).toBe(
      true,
    );

    const programs = message.instructions.map((i) => message.staticAccounts[i.programAddressIndex]);
    expect(programs).toEqual([COMPUTE_BUDGET, ED25519, KASOR_PROGRAM_ADDRESS]);
    expect(Buffer.from(message.instructions[1]?.data ?? []).toString("base64")).toBe(
      REAL_QUOTE.ed25519Instruction.data,
    );
  });

  it("lists the Attestor as an account of `draw` only, and `draw` carries the Card, the Player and the window end", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(outcome.reason);
    const { message } = decode(outcome.transaction);
    const attestorIndex = message.staticAccounts.indexOf(t.attestor.address);
    const users = message.instructions
      .map((ix, i) => ({ i, uses: ix.accountIndices?.includes(attestorIndex) ?? false }))
      .filter((x) => x.uses)
      .map((x) => x.i);
    expect(users).toEqual([2]);

    const draw = message.instructions[2];
    const accounts = (draw?.accountIndices ?? []).map((i) => message.staticAccounts[i]);
    expect(accounts).toContain(CARD);
    expect(accounts).toContain(CUSTODY);
    expect(accounts).toContain(t.player.address);
    expect(accounts).toContain(await loanAddress());
    expect(accounts).toContain(await ata(t.player.address));
    expect(accounts).toContain(USDC_MINT);
    expect(accounts).toContain(POLICY);
    const data = getDrawInstructionDataDecoder().decode(draw?.data ?? new Uint8Array());
    expect(data.principal).toBe(20n * USDC);
    expect(data.windowEnd).toBe(REAL_WINDOW_END);
    expect(data.ed25519IxIndex).toBe(1);
    expect(data.expectedLoanNumber).toBe(2n);
    expect(data.quote.price).toBe(REAL_PRICE);
    expect(data.quote.quoteId).toBe(BigInt(REAL_QUOTE.quoteId));
    expect(data.quote.expiresAt).toBe(BigInt(REAL_QUOTE.expiresAt));
    expect(data.quote.memo).toBe(REAL_QUOTE.memo);
  });

  it("reports what the Player is about to sign: fee, Floor, window end and the Deadline the Config implies", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.draw).toMatchObject({
      card: CARD,
      custody: CUSTODY,
      player: t.player.address,
      attestor: t.attestor.address,
      principal: 20n * USDC,
      fee: 200_000n,
      floor: REAL_PRICE,
      windowEnd: REAL_WINDOW_END,
      deadline: NOW + 900n,
    });
    expect(outcome.lastValidBlockHeight).toBe(1_000n);
  });

  it("with no Longest Loan the Deadline is the window end minus the buffer", async () => {
    const t = await setup({
      config: { limits: { ...(await world()).state.config.limits, longestLoanSecs: { __option: "None" } } },
    });
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.draw.deadline).toBe(REAL_WINDOW_END - 4n * 3_600n);
  });
});

describe("the end of the Buyback Window", () => {
  it("is taken from Collector Crypt and never from the request", async () => {
    const fromCc = NOW + 20n * 86_400n;
    const t = await setup({}, fromCc);
    const request = {
      ...t.request,
      windowEnd: "1",
      window_end: 1,
      buybackExpiresAt: "2030-01-01T00:00:00Z",
    } as AttestRequest;
    const outcome = await attestDraw(request, t.deps);
    if (!outcome.ok) throw new Error(outcome.reason);
    expect(outcome.draw.windowEnd).toBe(fromCc);
    const { message } = decode(outcome.transaction);
    const data = getDrawInstructionDataDecoder().decode(message.instructions[2]?.data ?? new Uint8Array());
    expect(data.windowEnd).toBe(fromCc);
    expect(t.cc.windowCalls).toEqual([CARD]);
  });
});

describe("refusals, so the Player is told before signing", () => {
  it("refuses a request it cannot read", async () => {
    const t = await setup();
    for (const bad of [
      { ...t.request, card: "not an address" },
      { ...t.request, player: "" },
      { ...t.request, principal: "0" },
      { ...t.request, principal: "twenty" },
      { ...t.request, principal: "-5" },
      { ...t.request, quote: { price: "1" } },
      { ...t.request, quote: undefined },
      null,
    ]) {
      refused(await attestDraw(bad as never, t.deps), "invalid-request");
    }
    expect(t.signs()).toBe(0);
  });

  it("accepts the whole Collector Crypt response as well as its quote object", async () => {
    const t = await setup();
    const outcome = await attestDraw({ ...t.request, quote: { success: true, quote: REAL_QUOTE } }, t.deps);
    expect(outcome.ok).toBe(true);
  });

  it("refuses a Loan that does not exist, is already drawn, or belongs to someone else", async () => {
    const t = await setup();
    t.state.loans.clear();
    refused(await attestDraw(t.request, t.deps), "loan-not-found");

    const drawn = await setup({ loan: { state: 1 } });
    refused(await attestDraw(drawn.request, drawn.deps), "loan-already-drawn");

    const other = await setup();
    const stranger = await setup();
    refused(
      await attestDraw({ ...other.request, player: stranger.player.address }, other.deps),
      "not-the-loans-player",
    );
    expect(other.signs() + drawn.signs()).toBe(0);
  });

  it("refuses while New Draws are paused", async () => {
    const t = await setup({ config: { paused: true } });
    refused(await attestDraw(t.request, t.deps), "paused");
    expect(t.signs()).toBe(0);
    expect(t.state.blockhashCalls).toBe(0);
  });

  it("refuses when its key is not the Attestor the Config names", async () => {
    const t = await setup();
    const stranger = await world();
    t.state.config = stranger.state.config;
    refused(await attestDraw(t.request, t.deps), "not-the-configured-attestor");
    expect(t.signs()).toBe(0);
  });

  it("refuses while Collector Crypt has frozen the Card's whole collection, or it cannot be read", async () => {
    const t = await setup();
    t.state.accounts.set(COLLECTION, collectionAccount(true));
    refused(await attestDraw(t.request, t.deps), "card-encumbered");
    t.state.accounts.delete(COLLECTION);
    refused(await attestDraw(t.request, t.deps), "card-encumbered");
    expect(t.signs()).toBe(0);
  });

  it("refuses a Card that its Custody does not hold, and a Player with no USDC account", async () => {
    const t = await setup();
    t.state.accounts.delete(CARD);
    refused(await attestDraw(t.request, t.deps), "card-not-in-custody");
    const elsewhere = await setup();
    const card = elsewhere.state.accounts.get(CARD);
    if (!card) throw new Error("the Card account is missing from the fake chain");
    elsewhere.state.accounts.set(CARD, { ...card, data: new Uint8Array(10) });
    refused(await attestDraw(elsewhere.request, elsewhere.deps), "card-not-in-custody");

    const noAta = await setup();
    noAta.state.accounts.delete(await ata(noAta.player.address));
    refused(await attestDraw(noAta.request, noAta.deps), "player-usdc-account-missing");
  });

  it("refuses a Card Collector Crypt will not buy back", async () => {
    const t = await setup();
    const deps = { ...t.deps, cc: fakeCc({ kind: "no-buyback" }) };
    refused(await attestDraw(t.request, deps), "no-buyback");
    expect(t.signs()).toBe(0);
  });

  it("refuses a Quote that expires too soon to be signed and sent", async () => {
    const t = await setup();
    const soon = { ...t.deps, now: () => BigInt(REAL_QUOTE.expiresAt) - 59n };
    refused(await attestDraw(t.request, soon), "quote-expired");
    const fine = { ...t.deps, now: () => BigInt(REAL_QUOTE.expiresAt) - 61n };
    expect((await attestDraw(t.request, fine)).ok).toBe(true);
    const gone = { ...t.deps, now: () => BigInt(REAL_QUOTE.expiresAt) + 1n };
    refused(await attestDraw(t.request, gone), "quote-expired");
  });

  it("refuses a Quote that is not Collector Crypt's offer for this Custody and Card", async () => {
    const t = await setup();
    refused(
      await attestDraw({ ...t.request, quote: { ...REAL_QUOTE, price: "29750001" } }, t.deps),
      "quote-does-not-match",
    );
    refused(
      await attestDraw({ ...t.request, quote: { ...REAL_QUOTE, memo: "other" } }, t.deps),
      "quote-does-not-match",
    );
    const other = await setup();
    other.state.loans.clear();
    const wrongCustody = await attestDraw(
      { ...t.request, card: "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z" },
      t.deps,
    );
    expect(wrongCustody.ok).toBe(false);
    expect(t.signs()).toBe(0);
  });

  it("refuses a window that has ended, or ends beyond the latest the Config accepts", async () => {
    const ended = await setup({}, NOW);
    refused(await attestDraw(ended.request, ended.deps), "window-ended");
    const past = await setup({}, NOW - 5n);
    refused(await attestDraw(past.request, past.deps), "window-ended");

    const farLimit = NOW + 31n * 86_400n;
    const atLimit = await setup({}, farLimit);
    expect((await attestDraw(atLimit.request, atLimit.deps)).ok).toBe(true);
    const beyond = await setup({}, farLimit + 1n);
    refused(await attestDraw(beyond.request, beyond.deps), "window-too-far");
  });

  it("refuses when less than the buffer plus the least time left remains, and not at the boundary", async () => {
    const need = 6n * 3_600n;
    const short = await setup({}, NOW + need - 1n);
    refused(await attestDraw(short.request, short.deps), "too-little-time-left");
    expect(short.signs()).toBe(0);
    const exact = await setup({}, NOW + need);
    expect((await attestDraw(exact.request, exact.deps)).ok).toBe(true);
  });

  it("refuses a principal below the smallest Draw, above the share of the Price, above the Loan cap or the total cap", async () => {
    const t = await setup();
    const ask = (principal: bigint) =>
      attestDraw({ ...t.request, principal: principal.toString(), maxFee: "100000000" }, t.deps);
    refused(await ask(10n * USDC - 1n), "below-smallest-draw");
    expect((await ask(10n * USDC)).ok).toBe(true);
    expect((await ask(22_312_500n)).ok).toBe(true);
    refused(await ask(22_312_501n), "above-share-limit");

    const cap = await setup({
      config: { limits: { ...(await world()).state.config.limits, maxLoan: 15n * USDC } },
    });
    refused(await attestDraw(cap.request, cap.deps), "above-loan-cap");

    const total = await setup({ config: { outstandingPrincipal: 981n * USDC } });
    refused(await attestDraw(total.request, total.deps), "above-total-cap");
    const justFits = await setup({ config: { outstandingPrincipal: 980n * USDC } });
    expect((await attestDraw(justFits.request, justFits.deps)).ok).toBe(true);
  });

  it("never signs, or even fetches a blockhash, for a refused request", async () => {
    const t = await setup({ config: { paused: true } });
    await attestDraw(t.request, t.deps);
    expect(t.signs()).toBe(0);
    expect(t.state.blockhashCalls).toBe(0);
  });

  it("says to try again when Collector Crypt's queue is full", async () => {
    const t = await setup();
    const deps = { ...t.deps, cc: fakeCc({ kind: "busy" }) };
    expect(await attestDraw(t.request, deps)).toMatchObject({
      ok: false,
      kind: "unavailable",
      reason: "collector-crypt-busy",
    });
    expect(t.signs()).toBe(0);
  });

  it("says it could not check, rather than refusing, when Collector Crypt or the chain cannot be reached", async () => {
    const t = await setup();
    const down = { ...t.deps, cc: fakeCc({ kind: "unreachable", detail: "HTTP 502" }) };
    expect(await attestDraw(t.request, down)).toMatchObject({
      ok: false,
      kind: "unavailable",
      reason: "collector-crypt-unreachable",
    });
    t.state.failWith = new Error("fetch failed");
    expect(await attestDraw(t.request, t.deps)).toMatchObject({
      ok: false,
      kind: "unavailable",
      reason: "chain-unreachable",
    });
    expect(t.signs()).toBe(0);
  });
});

describe("what the Attestor will sign", () => {
  it("signs once, for the transaction it built", async () => {
    const t = await setup();
    await attestDraw(t.request, t.deps);
    expect(t.signs()).toBe(1);
  });

  it("is the same Address as the key in the Config, so an unrelated key cannot be used by accident", async () => {
    const t = await setup();
    expect(t.attestor.address as Address).toBe(t.state.config.attestor);
  });
});

describe("the check that runs before anything is signed (the one the browser runs too)", () => {
  async function drawParts() {
    const t = await setup();
    const parsed = parseQuote(REAL_QUOTE);
    if ("error" in parsed) throw new Error(parsed.error);
    const lifetime = {
      blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never,
      lastValidBlockHeight: 1n,
    };
    const playerSigner = createNoopSigner(t.player.address);
    const draw = await getDrawInstructions({
      player: playerSigner,
      attestor: t.attestor,
      card: CARD,
      collection: COLLECTION,
      ccPolicy: POLICY,
      usdcMint: USDC_MINT,
      poolToken: await findPoolTokenAddress(USDC_MINT),
      playerToken: await ata(t.player.address),
      principal: 20n * USDC,
      expectedLoanNumber: 2n,
      termsVersion: 3,
      maxFee: 200_000n,
      minDeadline: NOW + 900n,
      quote: parsed.quote,
      windowEnd: REAL_WINDOW_END,
    });
    const compile = (instructions: Instruction[], feePayer: Address = t.player.address) =>
      compileTransaction(
        pipe(
          createTransactionMessage({ version: 0 }),
          (m) => setTransactionMessageFeePayerSigner(createNoopSigner(feePayer), m),
          (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
          (m) => appendTransactionMessageInstructions(instructions, m),
        ),
      );
    const expected: ExpectedDraw = {
      player: t.player.address,
      attestor: t.attestor.address,
      card: CARD,
      collection: COLLECTION,
      ccPolicy: POLICY,
      usdcMint: USDC_MINT,
      principal: 20n * USDC,
      expectedLoanNumber: 2n,
      termsVersion: 3,
      maxFee: 200_000n,
      minDeadline: NOW + 900n,
      windowEnd: REAL_WINDOW_END,
      quote: expectedQuote(parsed.quote),
    };
    return { t, draw, compile, expected };
  }

  it("refuses to sign a Draw whose three values are not the ones asked for", async () => {
    const { draw, compile, expected } = await drawParts();
    expect(await verifyDrawTransaction(compile(draw), { ...expected, termsVersion: 2 })).toMatchObject({
      ok: false,
      field: "termsVersion",
    });
    expect(await verifyDrawTransaction(compile(draw), { ...expected, maxFee: 199_999n })).toMatchObject({
      ok: false,
      field: "maxFee",
    });
    expect(
      await verifyDrawTransaction(compile(draw), { ...expected, minDeadline: NOW + 901n }),
    ).toMatchObject({ ok: false, field: "minDeadline" });
  });

  it.each(["swap", "bet", "market", "predict"])(
    "refuses a Draw request with %s before signing",
    async (field) => {
      const t = await setup();
      const request = { ...t.request, [field]: { market: CARD, side: "yes", minOutput: "1" } };
      refused(await attestDraw(request, t.deps), "invalid-request");
      expect(t.signs()).toBe(0);
    },
  );

  it.each([
    [
      "a pm-AMM swap",
      {
        programAddress: address("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
        data: new Uint8Array(Buffer.from("f8c69e91e17587c801404b4c000000000068189c0000000000", "hex")),
      },
    ],
    ["an unknown program", { programAddress: CARD, data: new Uint8Array([1]) }],
  ] as const)("refuses a Draw followed by %s", async (_, extra) => {
    const { draw, compile, expected } = await drawParts();
    expect(await verifyDrawTransaction(compile([...draw, extra]), expected)).toMatchObject({
      ok: false,
      field: "instructions",
    });
  });

  it("refuses a second Draw instruction from the allowed program", async () => {
    const { draw, compile, expected } = await drawParts();
    expect(await verifyDrawTransaction(compile([...draw, draw[2] as Instruction]), expected)).toMatchObject({
      ok: false,
      field: "instructions",
    });
  });

  it("accepts exactly the Draw it builds", async () => {
    const { draw, compile, expected } = await drawParts();
    expect(await verifyDrawTransaction(compile(draw), expected)).toEqual({ ok: true });
  });

  it("refuses a transaction in which the Attestor's key is listed on another instruction", async () => {
    const { t, draw, compile, expected } = await drawParts();
    const extra: Instruction = {
      programAddress: address("11111111111111111111111111111111"),
      accounts: [
        { address: t.attestor.address, role: AccountRole.READONLY_SIGNER, signer: t.attestor } as never,
      ],
      data: new Uint8Array([1]),
    };
    expect(await verifyDrawTransaction(compile([...draw, extra]), expected)).toMatchObject({
      ok: false,
      field: "instructions",
    });
    expect(await verifyDrawTransaction(compile([extra, ...draw]), expected)).toMatchObject({
      ok: false,
      field: "instructions",
    });
    const [budget, ...rest] = draw as [Instruction, ...Instruction[]];
    const sneaky = { ...budget, accounts: extra.accounts } as Instruction;
    expect(await verifyDrawTransaction(compile([sneaky, ...rest]), expected)).toMatchObject({
      ok: false,
      field: "computeBudget",
    });
  });

  it("refuses another fee payer, another principal, another window end and another Loan number", async () => {
    const { t, draw, compile, expected } = await drawParts();
    expect(await verifyDrawTransaction(compile(draw, t.attestor.address), expected)).toMatchObject({
      ok: false,
      field: "signers",
    });
    expect(await verifyDrawTransaction(compile(draw), { ...expected, principal: 21n * USDC })).toMatchObject({
      ok: false,
      field: "principal",
    });
    expect(
      await verifyDrawTransaction(compile(draw), { ...expected, windowEnd: REAL_WINDOW_END + 1n }),
    ).toMatchObject({ ok: false, field: "windowEnd" });
    expect(await verifyDrawTransaction(compile(draw), { ...expected, expectedLoanNumber: 3n })).toMatchObject(
      { ok: false, field: "loanNumber" },
    );
  });

  it("refuses an Ed25519 instruction that is not the Quote's own", async () => {
    const { draw, compile, expected } = await drawParts();
    const swapped = [draw[0], { ...draw[1], data: new Uint8Array(144) }, draw[2]] as Instruction[];
    expect(await verifyDrawTransaction(compile(swapped), expected)).toMatchObject({
      ok: false,
      field: "verification",
    });
  });

  it("refuses a Quote in `draw` that is not the one the Attestor fetched", async () => {
    const { draw, compile, expected } = await drawParts();
    expect(
      await verifyDrawTransaction(compile(draw), {
        ...expected,
        quote: { ...(expected.quote as NonNullable<ExpectedDraw["quote"]>), price: 1n },
      }),
    ).toMatchObject({ ok: false, field: "quote" });
  });
});

describe("createAttestor", () => {
  it("binds the dependencies so the caller passes only the request", async () => {
    const t = await setup();
    const attest = createAttestor(t.deps);
    expect((await attest(t.request)).ok).toBe(true);
  });
});

describe("the Claim account", () => {
  it("is part of the Draw: `draw` names the Player's Claim account and the Player pays for it", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(outcome.reason);
    const { message } = decodeV0Message(decodeWire(outcome.transaction).messageBytes) && {
      message: decodeV0Message(decodeWire(outcome.transaction).messageBytes),
    };
    const accounts = (message.instructions[2]?.accountIndices ?? []).map((i) => message.staticAccounts[i]);
    expect(accounts).toContain(await findClaimTokenAddress(t.player.address, USDC_MINT));
    expect(accounts).toContain("11111111111111111111111111111111");
    expect(accounts).toContain("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
  });
});

describe("the lookup table", () => {
  it("builds the Draw on the table the service was given, and names only that table", async () => {
    const t = await setup();
    const tables = await lookupTableFor();
    const [table] = Object.keys(tables) as Address[];
    const outcome = await attestDraw(t.request, { ...t.deps, lookupTables: tables });
    if (!outcome.ok) throw new Error(outcome.reason);
    const { message } = decode(outcome.transaction);
    expect(message.addressTableLookups?.map((l) => l.lookupTableAddress)).toEqual([table]);
    const accounts = resolveAccounts(message, tables);
    const draw = message.instructions[2];
    const used = (draw?.accountIndices ?? []).map((i) => accounts[i]);
    expect(used).toContain(CARD);
    expect(used).toContain(USDC_MINT);
    expect(used).toContain(POLICY);
  });

  it("leaves the Draw with room to spare when the memo is at its 256-byte bound", async () => {
    const t = await setup();
    const tables = await lookupTableFor();
    const quote = await quoteWithMemo(256);
    const withTable = await attestDraw({ ...t.request, quote }, { ...t.deps, lookupTables: tables });
    if (!withTable.ok) throw new Error(`refused: ${withTable.reason}`);
    expect(Buffer.from(withTable.transaction, "base64").length).toBeLessThanOrEqual(1_232 - 100);
    refused(await attestDraw({ ...t.request, quote }, t.deps), "draw-too-large");
  });

  it("refuses a transaction built on a table other than the one it was given", async () => {
    const { t, draw, expected } = await (async () => {
      const t = await setup();
      const parsed = parseQuote(REAL_QUOTE);
      if ("error" in parsed) throw new Error(parsed.error);
      const draw = await getDrawInstructions({
        player: createNoopSigner(t.player.address),
        attestor: t.attestor,
        card: CARD,
        collection: COLLECTION,
        ccPolicy: POLICY,
        usdcMint: USDC_MINT,
        poolToken: await findPoolTokenAddress(USDC_MINT),
        playerToken: await ata(t.player.address),
        expectedLoanNumber: 2n,
        termsVersion: 3,
        maxFee: 200_000n,
        minDeadline: NOW + 900n,
        principal: 20n * USDC,
        quote: parsed.quote,
        windowEnd: REAL_WINDOW_END,
      });
      const expected: ExpectedDraw = {
        player: t.player.address,
        attestor: t.attestor.address,
        card: CARD,
        collection: COLLECTION,
        ccPolicy: POLICY,
        usdcMint: USDC_MINT,
        principal: 20n * USDC,
        expectedLoanNumber: 2n,
        termsVersion: 3,
        maxFee: 200_000n,
        minDeadline: NOW + 900n,
        windowEnd: REAL_WINDOW_END,
        quote: expectedQuote(parsed.quote),
      };
      return { t, draw, expected };
    })();
    const tables = await lookupTableFor();
    const compile = (given: Record<Address, Address[]>) =>
      compileTransaction(
        pipe(
          createTransactionMessage({ version: 0 }),
          (m) => setTransactionMessageFeePayerSigner(createNoopSigner(t.player.address), m),
          (m) =>
            setTransactionMessageLifetimeUsingBlockhash(
              {
                blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as never,
                lastValidBlockHeight: 1n,
              },
              m,
            ),
          (m) => appendTransactionMessageInstructions(draw, m),
          (m) => compressTransactionMessageUsingAddressLookupTables(m, given),
        ),
      );
    expect(await verifyDrawTransaction(compile(tables), { ...expected, lookupTables: tables })).toEqual({
      ok: true,
    });
    expect(await verifyDrawTransaction(compile(tables), { ...expected, lookupTables: {} })).toMatchObject({
      ok: false,
      field: "lookupTable",
    });
  });
});

describe("the terms the Player accepted", () => {
  it("refuses a request that lacks any of the three, as an old browser's request does", async () => {
    const t = await setup();
    for (const field of ["termsVersion", "maxFee", "minDeadline"] as const) {
      const request = { ...t.request } as Record<string, unknown>;
      delete request[field];
      refused(await attestDraw(request as unknown as AttestRequest, t.deps), "invalid-request");
    }
    const old = {
      card: t.request.card,
      player: t.request.player,
      principal: t.request.principal,
      quote: t.request.quote,
    };
    refused(await attestDraw(old as AttestRequest, t.deps), "invalid-request");
    expect(t.signs()).toBe(0);
  });

  it("reads each of them strictly", async () => {
    const t = await setup();
    for (const bad of [
      { termsVersion: "3" },
      { termsVersion: 2.5 },
      { termsVersion: -1 },
      { maxFee: "-1" },
      { maxFee: "0x10" },
      { maxFee: 200_000 },
      { minDeadline: "tomorrow" },
      { minDeadline: -5 },
    ]) {
      refused(
        await attestDraw({ ...t.request, ...bad } as unknown as AttestRequest, t.deps),
        "invalid-request",
      );
    }
  });

  it("refuses a terms version other than the one this service builds", async () => {
    const t = await setup();
    for (const version of [0, 1, 2, 4]) {
      refused(await attestDraw({ ...t.request, termsVersion: version }, t.deps), "terms-version-unsupported");
    }
    expect((await attestDraw({ ...t.request, termsVersion: 3 }, t.deps)).ok).toBe(true);
    expect(t.signs()).toBe(1);
  });

  it("refuses a fee above the most the Player accepted, and not at it", async () => {
    const t = await setup();
    refused(await attestDraw({ ...t.request, maxFee: "199999" }, t.deps), "fee-above-max");
    expect((await attestDraw({ ...t.request, maxFee: "200000" }, t.deps)).ok).toBe(true);
    expect((await attestDraw({ ...t.request, maxFee: 300_000n }, t.deps)).ok).toBe(true);
    const raised = await setup({
      config: { limits: { ...(await world()).state.config.limits, feeBps: 150 } },
    });
    refused(await attestDraw(raised.request, raised.deps), "fee-above-max");
  });

  it("refuses a Deadline earlier than the earliest the Player accepted, and not at it", async () => {
    const t = await setup();
    refused(
      await attestDraw({ ...t.request, minDeadline: (NOW + 901n).toString() }, t.deps),
      "deadline-below-min",
    );
    expect((await attestDraw({ ...t.request, minDeadline: (NOW + 900n).toString() }, t.deps)).ok).toBe(true);
    expect((await attestDraw({ ...t.request, minDeadline: "0" }, t.deps)).ok).toBe(true);
    expect(t.signs()).toBe(2);
  });

  it("signs a Draw that carries exactly the three values asked for, and reports them", async () => {
    const t = await setup();
    const outcome = await attestDraw(
      { ...t.request, maxFee: "250000", minDeadline: (NOW + 123n).toString() },
      t.deps,
    );
    if (!outcome.ok) throw new Error(outcome.reason);
    const { message } = decode(outcome.transaction);
    const data = getDrawInstructionDataDecoder().decode(message.instructions[2]?.data ?? new Uint8Array());
    expect(data.termsVersion).toBe(3);
    expect(data.maxFee).toBe(250_000n);
    expect(data.minDeadline).toBe(NOW + 123n);
    expect(outcome.draw).toMatchObject({ termsVersion: 3, maxFee: 250_000n, minDeadline: NOW + 123n });
  });
});
