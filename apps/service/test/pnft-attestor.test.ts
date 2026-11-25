// The Attestor and the preflight for a programmable NFT, against the real devnet pNFT's accounts, rule set and
// Collector Crypt's real lookup table.

import { createHash } from "node:crypto";
import {
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  DRAW_PNFT_DISCRIMINATOR,
  findCardMarginPda,
  getPnftLookupTableAddresses,
  STANDARD_PNFT,
  verifyDrawTransaction,
} from "@card-margin/sdk";
import {
  type Address,
  address,
  generateKeyPairSigner,
  getAddressEncoder,
  getBase64Encoder,
  getTransactionDecoder,
  type KeyPairSigner,
} from "@solana/kit";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type AttestDeps,
  type AttestOutcome,
  type AttestorAlert,
  type AttestRequest,
  attestDraw,
  pnftLendable,
  preflightDraw,
  resetProgramHashCacheForTests,
} from "../src/attestor";
import { UPGRADEABLE_LOADER } from "../src/program-hash";
import { expectedQuote, parseQuote } from "../src/quote";
import { decodeV0Message, resolveAccounts } from "../src/transaction";
import {
  collectionKeyAt,
  collectorCryptTableEntries,
  custodyHolds,
  DEVNET_REVIEWED_REVISION,
  FOUNDATION_RULE_SET_ADDRESS,
  PNFT_METADATA,
  PNFT_MINT,
  PNFT_MINT_ACCOUNT,
  PNFT_RULE_SET,
  patched,
  quoteFor,
} from "./pnft-fixtures";
import {
  ata,
  CC_PROGRAM,
  fakeCc,
  fakeChain,
  loanAddress,
  loanFor,
  lookupTableFor,
  NOW,
  OPEN_GATES,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  USDC_MINT,
  world,
} from "./support";

const TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
const RENT_VAULT = address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk");
const STRANGER = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
const key = (a: Address) => getAddressEncoder().encode(a);

async function pnftTable() {
  const addresses = await getPnftLookupTableAddresses({
    collectorCryptEntries: collectorCryptTableEntries(),
    usdcMint: USDC_MINT,
    rentVault: RENT_VAULT,
  });
  return { [TABLE]: addresses } as Record<Address, Address[]>;
}

const CORE_TABLE = address("9xQeWvG8dTXLtwLMsmCgUdZQCaZtTAHQq5oZVSGeMGKk");

/** The Core table: the same kind of entries under another address, so a test can tell which table a Draw used. */
async function coreTable() {
  const [core] = Object.values(await lookupTableFor());
  return { [CORE_TABLE]: core } as Record<Address, Address[]>;
}

async function setup(
  options: {
    pnft?: AttestDeps["pnft"];
    standard?: number;
    table?: boolean;
    quoteStandard?: string | undefined;
    memo?: string;
  } = {},
) {
  const w = await world();
  const [custody] = await findCardMarginPath(PNFT_MINT);
  const loanAddr = await loanAddress(PNFT_MINT);
  w.state.loans = new Map([
    [loanAddr, loanFor(w.player.address, { card: PNFT_MINT, standard: options.standard ?? STANDARD_PNFT })],
  ]);
  const held = await custodyHolds(custody);
  w.state.accounts = new Map([
    [await ata(w.player.address), w.state.accounts.get(await ata(w.player.address)) as never],
    [PNFT_MINT, PNFT_MINT_ACCOUNT],
    [PNFT_METADATA.address, PNFT_METADATA],
    [FOUNDATION_RULE_SET_ADDRESS, PNFT_RULE_SET],
    [held.token.address, held.token],
    [held.record.address, held.record],
  ]);
  let signs = 0;
  const attestor: KeyPairSigner = {
    ...w.attestor,
    signTransactions: async (...args: Parameters<KeyPairSigner["signTransactions"]>) => {
      signs++;
      return w.attestor.signTransactions(...args);
    },
  };
  const alerts: AttestorAlert[] = [];
  const deps: AttestDeps = {
    attestor,
    chain: fakeChain(w.state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
    ...OPEN_GATES,
    pnft: options.pnft ?? { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION },
    // Distinct addresses, holding many of the same accounts: a pNFT Draw must name ours and only ours.
    lookupTables: await coreTable(),
    ...(options.table === false ? {} : { pnftLookupTables: await pnftTable() }),
    alert: (alert) => {
      alerts.push(alert);
    },
  };
  const quote = quoteFor({
    card: PNFT_MINT,
    custody,
    base: (options.memo === undefined ? REAL_QUOTE : { ...REAL_QUOTE, memo: options.memo }) as never,
    ccProgram: CC_PROGRAM,
    usdcMint: USDC_MINT,
    standard: "quoteStandard" in options ? options.quoteStandard : "pnft",
  });
  const request: AttestRequest = {
    card: PNFT_MINT,
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote,
  };
  return { ...w, custody, held, deps, request, alerts, signs: () => signs, quote };
}

const findCardMarginPath = (card: Address) => findCardMarginPda("custody", card);

function refused(outcome: AttestOutcome, reason: string) {
  expect(outcome).toMatchObject({ ok: false, kind: "refused", reason });
}

describe("a pNFT Draw through the Attestor", () => {
  it("signs a clean pNFT: draw_pnft, the Attestor's signature on draw only, within one packet, checked by the shared function", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason} ${outcome.message}`);
    const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(outcome.transaction)));
    expect(new Uint8Array(getBase64Encoder().encode(outcome.transaction)).length).toBeLessThanOrEqual(1_232);
    const message = decodeV0Message(tx.messageBytes);
    const draw = message.instructions[2];
    expect(Array.from(draw?.data?.slice(0, 8) ?? [])).toEqual(Array.from(DRAW_PNFT_DISCRIMINATOR));
    const attestorIndex = message.staticAccounts.indexOf(t.attestor.address);
    const users = message.instructions
      .map((ix, i) => ({ i, uses: ix.accountIndices?.includes(attestorIndex) ?? false }))
      .filter((x) => x.uses)
      .map((x) => x.i);
    expect(users).toEqual([2]);
    expect(tx.signatures[t.attestor.address]).toBeTruthy();
    // the same function the browser runs accepts the very bytes that were signed
    const parsed = parseQuote(t.quote);
    if ("error" in parsed) throw new Error(parsed.error);
    const config = t.state.config;
    expect(
      await verifyDrawTransaction(tx as never, {
        standard: STANDARD_PNFT,
        player: t.player.address,
        attestor: t.attestor.address,
        card: PNFT_MINT,
        ccPolicy: config.ccPolicy,
        usdcMint: config.usdcMint,
        principal: 20n * USDC,
        expectedLoanNumber: 2n,
        termsVersion: 3,
        maxFee: 200_000n,
        minDeadline: NOW + 900n,
        windowEnd: REAL_WINDOW_END,
        quote: expectedQuote(parsed.quote),
        lookupTables: await pnftTable(),
      }),
    ).toEqual({ ok: true });
    // and the transaction names no lookup table but ours
    expect(message.addressTableLookups?.map((l) => l.lookupTableAddress)).toEqual([TABLE]);
    expect(resolveAccounts(message, await pnftTable())).toContain(PNFT_MINT);
    expect(outcome.draw.card).toBe(PNFT_MINT);
    expect(t.signs()).toBe(1);
  });

  it("compresses a pNFT Draw with our table alone even when the Core table, at another address, holds the same accounts", async () => {
    const t = await setup();
    const overlap = Object.values(await pnftTable())[0].filter((a) =>
      Object.values(t.deps.lookupTables ?? {})[0].includes(a),
    );
    expect(overlap.length, "the two tables share accounts, so the choice matters").toBeGreaterThan(0);
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason}`);
    const bytes = new Uint8Array(getBase64Encoder().encode(outcome.transaction));
    expect(bytes.length).toBeLessThanOrEqual(1_232);
    const message = decodeV0Message(getTransactionDecoder().decode(bytes).messageBytes);
    expect(message.addressTableLookups?.map((l) => l.lookupTableAddress)).toEqual([TABLE]);
    // the browser knows only the pNFT table: it accepts what the server built
    const parsed = parseQuote(t.quote);
    if ("error" in parsed) throw new Error(parsed.error);
    const config = t.state.config;
    expect(
      await verifyDrawTransaction(getTransactionDecoder().decode(bytes) as never, {
        standard: STANDARD_PNFT,
        player: t.player.address,
        attestor: t.attestor.address,
        card: PNFT_MINT,
        ccPolicy: config.ccPolicy,
        usdcMint: config.usdcMint,
        principal: 20n * USDC,
        expectedLoanNumber: 2n,
        termsVersion: 3,
        maxFee: 200_000n,
        minDeadline: NOW + 900n,
        windowEnd: REAL_WINDOW_END,
        quote: expectedQuote(parsed.quote),
        lookupTables: await pnftTable(),
      }),
    ).toEqual({ ok: true });
  });

  it("refuses every pNFT plainly while pNFTs are off, whether or not a Loan exists, and signs nothing", async () => {
    const t = await setup({ pnft: "off" });
    refused(await attestDraw(t.request, t.deps), "pnft-not-enabled");
    t.state.loans.clear();
    refused(await attestDraw(t.request, t.deps), "pnft-not-enabled");
    expect(t.signs()).toBe(0);
  });

  it("says so before anything else about the Loan is looked at, even on a paused network", async () => {
    const t = await setup({ pnft: "off" });
    t.state.config = { ...t.state.config, paused: true };
    refused(await attestDraw(t.request, t.deps), "pnft-not-enabled");
  });

  it("refuses a Loan whose standard is neither Core nor pNFT, by name", async () => {
    const t = await setup({ standard: 7 });
    refused(await attestDraw(t.request, t.deps), "unsupported-standard");
    expect(t.signs()).toBe(0);
  });

  it("refuses a pNFT's Loan when the Card is not in the Custody, and when it is a Core Loan for a mint", async () => {
    const t = await setup();
    t.state.accounts.delete(t.held.token.address);
    refused(await attestDraw(t.request, t.deps), "card-not-in-custody");
    const core = await setup({ standard: 0 });
    refused(await attestDraw(core.request, core.deps), "card-not-in-custody");
    expect(t.signs() + core.signs()).toBe(0);
  });

  it("refuses a record with a delegate role and no delegate address, whatever the role, as the program does", async () => {
    for (let role = 0; role <= 6; role++) {
      const t = await setup();
      t.state.accounts.set(
        t.held.record.address,
        patched(t.held.record, (d) => {
          d[5] = 1;
          d[6] = role;
        }),
      );
      refused(await attestDraw(t.request, t.deps), "card-encumbered");
      expect(t.signs()).toBe(0);
    }
  });

  it("refuses a locked, listed or delegated record, a delegate on the token account, and a locked transfer", async () => {
    const changes: ((t: Awaited<ReturnType<typeof setup>>) => void)[] = [
      (t) =>
        t.state.accounts.set(
          t.held.record.address,
          patched(t.held.record, (d) => (d[2] = 1)),
        ),
      (t) =>
        t.state.accounts.set(
          t.held.record.address,
          patched(t.held.record, (d) => (d[2] = 2)),
        ),
      (t) =>
        t.state.accounts.set(
          t.held.record.address,
          patched(t.held.record, (d) => {
            d[4] = 1;
            d.set(key(STRANGER), 5);
          }),
        ),
      (t) =>
        t.state.accounts.set(
          t.held.record.address,
          patched(t.held.record, (d) => {
            d[6] = 1;
            d.set(key(STRANGER), 7);
          }),
        ),
      (t) =>
        t.state.accounts.set(
          t.held.token.address,
          patched(t.held.token, (d) => (d[72] = 1)),
        ),
    ];
    for (const change of changes) {
      const t = await setup();
      change(t);
      refused(await attestDraw(t.request, t.deps), "card-encumbered");
      expect(t.signs()).toBe(0);
    }
  });

  it("refuses a Card outside Collector Crypt's verified collection, an unverified one, and one that is not a pNFT", async () => {
    const at = collectionKeyAt(PNFT_METADATA.data, COLLECTOR_CRYPT_PNFT_COLLECTION);
    const cases: [(d: Uint8Array) => void, string][] = [
      [(d) => d.set(key(STRANGER), at), "card-not-collector-crypts"],
      [(d) => (d[at - 1] = 0), "card-not-collector-crypts"],
      [(d) => (d[at - 3] = 0), "card-not-a-pnft"],
    ];
    for (const [patch, reason] of cases) {
      const t = await setup();
      t.state.accounts.set(PNFT_METADATA.address, patched(PNFT_METADATA, patch));
      refused(await attestDraw(t.request, t.deps), reason);
      expect(t.signs()).toBe(0);
    }
    const missing = await setup();
    missing.state.accounts.delete(PNFT_METADATA.address);
    refused(await attestDraw(missing.request, missing.deps), "card-not-a-pnft");
  });

  it("refuses a rule set that is not the Foundation one", async () => {
    const t = await setup();
    const at = Buffer.from(PNFT_METADATA.data).indexOf(Buffer.from(key(FOUNDATION_RULE_SET_ADDRESS)));
    t.state.accounts.set(
      PNFT_METADATA.address,
      patched(PNFT_METADATA, (d) => d.set(key(STRANGER), at)),
    );
    refused(await attestDraw(t.request, t.deps), "rule-set-not-allowed");
    expect(t.alerts).toEqual([]);
  });

  it("refuses when the rule set's latest revision is not the reviewed one, in both directions, and raises an alert each time", async () => {
    for (const reviewed of [1, 3]) {
      const t = await setup({ pnft: { reviewedRuleSetRevision: reviewed } });
      refused(await attestDraw(t.request, t.deps), "rule-set-revision-unreviewed");
      await Promise.resolve();
      expect(t.alerts).toHaveLength(1);
      expect(t.alerts[0]?.event).toBe("rule-set-revision-unreviewed");
      expect(t.alerts[0]?.text).toContain(`latest revision is 2, the one reviewed is ${reviewed}`);
      expect(t.signs()).toBe(0);
    }
  });

  it("refuses when the rule set account cannot be read, and an alert is raised", async () => {
    const t = await setup();
    t.state.accounts.delete(FOUNDATION_RULE_SET_ADDRESS);
    refused(await attestDraw(t.request, t.deps), "rule-set-revision-unreviewed");
    await Promise.resolve();
    expect(t.alerts).toHaveLength(1);
  });

  it("a failing alert hook does not change the refusal", async () => {
    const t = await setup({ pnft: { reviewedRuleSetRevision: 9 } });
    const deps = {
      ...t.deps,
      alert: () => {
        throw new Error("webhook down");
      },
    };
    refused(await attestDraw(t.request, deps), "rule-set-revision-unreviewed");
  });

  it("takes the Card's standard from the Loan on chain, never from the Quote the client sent: whatever the Quote says, the Draw is a draw_pnft", async () => {
    for (const standard of ["core", undefined, "nft", "pnft"]) {
      const t = await setup({ quoteStandard: standard });
      const outcome = await attestDraw(t.request, t.deps);
      if (!outcome.ok) throw new Error(`refused for ${String(standard)}: ${outcome.reason}`);
      const tx = getTransactionDecoder().decode(
        new Uint8Array(getBase64Encoder().encode(outcome.transaction)),
      );
      const draw = decodeV0Message(tx.messageBytes).instructions[2];
      expect(Array.from(draw?.data?.slice(0, 8) ?? [])).toEqual(Array.from(DRAW_PNFT_DISCRIMINATOR));
    }
  });

  it("refuses a Quote whose memo is over the 100 bytes a pNFT Settle accepts, counting bytes and not characters, and signs nothing", async () => {
    expect(new TextEncoder().encode(REAL_QUOTE.memo).length).toBeLessThanOrEqual(100);
    for (const memo of ["m".repeat(101), "é".repeat(51)]) {
      const t = await setup({ memo });
      refused(await attestDraw(t.request, t.deps), "quote-memo-too-long");
      expect(t.signs()).toBe(0);
    }
    const exact = await setup({ memo: "é".repeat(50) });
    expect((await attestDraw(exact.request, exact.deps)).ok).toBe(true);
  });

  it("refuses a pNFT Draw that cannot fit in one packet without a lookup table of ours", async () => {
    const t = await setup({ table: false });
    refused(await attestDraw(t.request, t.deps), "draw-too-large");
    expect(t.signs()).toBe(0);
  });

  it("is not reached by the Core Card's path: a Core Loan still needs a Core asset", async () => {
    const core = await world();
    const deps: AttestDeps = {
      attestor: core.attestor,
      chain: fakeChain(core.state),
      cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
      now: () => NOW,
      ...OPEN_GATES,
      pnft: { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION },
    };
    const outcome = await attestDraw(
      {
        card: "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h",
        player: core.player.address,
        principal: (20n * USDC).toString(),
        termsVersion: 3,
        maxFee: "200000",
        minDeadline: (NOW + 900n).toString(),
        quote: REAL_QUOTE,
      },
      deps,
    );
    expect(outcome.ok).toBe(true);
  });
});

describe("the preflight for a pNFT, through the same checks", () => {
  /** The Player's own wallet holds the Card, as it does before the Deposit; `change` spoils it. */
  async function holding(t: Awaited<ReturnType<typeof setup>>) {
    const mine = await custodyHolds(t.player.address);
    t.state.accounts.set(mine.token.address, mine.token);
    t.state.accounts.set(mine.record.address, mine.record);
    return mine;
  }
  const ask = async (t: Awaited<ReturnType<typeof setup>>, card: string | undefined = PNFT_MINT) => {
    return preflightDraw({ player: t.player.address, principal: (20n * USDC).toString(), card }, t.deps);
  };

  it("refuses a Card the Player's own associated account does not hold, or whose record is locked or delegated, before a Deposit that would fail", async () => {
    const away = await setup();
    away.state.loans.clear(); // before the Deposit: no Loan yet
    // held somewhere else: the associated account of the Player is empty
    const refusedAway = await preflightDraw(
      { player: away.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
      away.deps,
    );
    expect(refusedAway).toMatchObject({ ok: false, reason: "card-not-held" });
    const spoilers: ((mine: Awaited<ReturnType<typeof holding>>, t: typeof away) => void)[] = [
      (mine, t) =>
        t.state.accounts.set(
          mine.record.address,
          patched(mine.record, (d) => (d[2] = 1)),
        ),
      (mine, t) =>
        t.state.accounts.set(
          mine.record.address,
          patched(mine.record, (d) => {
            d[4] = 1;
            d.set(key(STRANGER), 5);
          }),
        ),
      (mine, t) =>
        t.state.accounts.set(
          mine.token.address,
          patched(mine.token, (d) => (d[72] = 1)),
        ),
    ];
    for (const spoil of spoilers) {
      const t = await setup();
      t.state.loans.clear();
      spoil(await holding(t), t);
      expect(
        await preflightDraw(
          { player: t.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
          t.deps,
        ),
      ).toMatchObject({ ok: false, reason: "card-encumbered" });
    }
  });

  it("resumes a borrow after the Deposit: with this Player's Deposited Loan it checks the Custody's holding, not the Player's account, which is empty by then", async () => {
    const t = await setup();
    expect(
      await preflightDraw(
        { player: t.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
        t.deps,
      ),
    ).toMatchObject({ ok: true });
  });

  it("still judges the Custody's record and token account on a resume, and ignores another Player's Loan", async () => {
    const spoiled = await setup();
    spoiled.state.accounts.set(
      spoiled.held.record.address,
      patched(spoiled.held.record, (d) => (d[2] = 1)),
    );
    expect(
      await preflightDraw(
        { player: spoiled.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
        spoiled.deps,
      ),
    ).toMatchObject({ ok: false, reason: "card-encumbered" });
    // someone else's Deposited Loan is no reason to look at the Custody: this Player's own account is what must hold it
    const other = await setup();
    const stranger = await generateKeyPairSigner();
    expect(
      await preflightDraw(
        { player: stranger.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
        other.deps,
      ),
    ).toMatchObject({ ok: false, reason: "card-not-held" });
  });

  it("passes a clean pNFT, and checks nothing about the Card when none is named", async () => {
    const t = await setup();
    expect(await ask(t)).toMatchObject({ ok: true });
    expect(await ask(t, undefined)).toMatchObject({ ok: true });
    expect(t.alerts).toEqual([]);
  });

  it("refuses with the same reasons as the Draw: off, wrong collection, other rule set, unreviewed revision", async () => {
    const off = await setup({ pnft: "off" });
    expect(await ask(off)).toMatchObject({ ok: false, reason: "pnft-not-enabled" });

    const at = collectionKeyAt(PNFT_METADATA.data, COLLECTOR_CRYPT_PNFT_COLLECTION);
    const other = await setup();
    other.state.accounts.set(
      PNFT_METADATA.address,
      patched(PNFT_METADATA, (d) => d.set(key(STRANGER), at)),
    );
    expect(await ask(other)).toMatchObject({ ok: false, reason: "card-not-collector-crypts" });

    const ruleAt = Buffer.from(PNFT_METADATA.data).indexOf(Buffer.from(key(FOUNDATION_RULE_SET_ADDRESS)));
    const rules = await setup();
    rules.state.accounts.set(
      PNFT_METADATA.address,
      patched(PNFT_METADATA, (d) => d.set(key(STRANGER), ruleAt)),
    );
    expect(await ask(rules)).toMatchObject({ ok: false, reason: "rule-set-not-allowed" });

    const revision = await setup({ pnft: { reviewedRuleSetRevision: 3 } });
    expect(await ask(revision)).toMatchObject({ ok: false, reason: "rule-set-revision-unreviewed" });
    await Promise.resolve();
    expect(revision.alerts).toHaveLength(1);
  });

  it("does not look at the Custody before a Deposit, since the Card is still in the Player's wallet", async () => {
    const t = await setup();
    t.state.loans.clear();
    await holding(t);
    t.state.accounts.delete(t.held.token.address);
    t.state.accounts.delete(t.held.record.address);
    expect(await ask(t)).toMatchObject({ ok: true });
  });

  it("leaves a Core Card alone, and refuses a Card of a kind it does not know", async () => {
    const t = await setup();
    const core = await world();
    t.state.accounts.set(
      core.state.accounts.keys().next().value as Address,
      [...core.state.accounts.values()][0] as never,
    );
    expect(await ask(t, "4jSyN6uPxkWwEe42to8uinQ5Pj6R8ME2hyw4yq8rKM7h")).toMatchObject({ ok: true });
    expect(await ask(t, STRANGER)).toMatchObject({ ok: false, reason: "unsupported-standard" });
  });
});

describe("the cc_buyback the Bot was tested against, at a Draw", () => {
  beforeEach(() => resetProgramHashCacheForTests());
  const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4]);
  const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

  function deploy(t: Awaited<ReturnType<typeof setup>>, elf: Uint8Array) {
    const data = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
    const program = new Uint8Array(36);
    program[0] = 2;
    program.set(key(data), 4);
    const programData = new Uint8Array(45 + elf.length + 8);
    programData[0] = 3;
    programData.set(elf, 45);
    t.state.accounts.set(CC_PROGRAM, { address: CC_PROGRAM, owner: UPGRADEABLE_LOADER, data: program });
    t.state.accounts.set(data, { address: data, owner: UPGRADEABLE_LOADER, data: programData });
  }
  const withHash = (t: Awaited<ReturnType<typeof setup>>, hash: string): AttestDeps => ({
    ...t.deps,
    pnft: { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION, ccBuybackHash: hash },
  });

  it("signs while the deployed program is the tested one", async () => {
    const t = await setup();
    deploy(t, ELF);
    expect((await attestDraw(t.request, withHash(t, hashOf(ELF)))).ok).toBe(true);
    expect(t.alerts).toEqual([]);
  });

  it("refuses plainly, in the Draw and in the preflight, and raises an alert, while the deployed program differs", async () => {
    const t = await setup();
    deploy(t, new Uint8Array([...ELF, 9]));
    const deps = withHash(t, hashOf(ELF));
    refused(await attestDraw(t.request, deps), "pnft-not-enabled");
    expect(
      await preflightDraw(
        { player: t.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
        deps,
      ),
    ).toMatchObject({ ok: false, reason: "pnft-not-enabled" });
    expect(t.signs()).toBe(0);
    await new Promise((resolve) => setTimeout(resolve));
    expect(t.alerts.map((a) => a.event)).toContain("cc-buyback-changed");
  });

  it("refuses while the program cannot be read, and signs nothing", async () => {
    const t = await setup();
    refused(await attestDraw(t.request, withHash(t, hashOf(ELF))), "pnft-not-enabled");
    expect(t.signs()).toBe(0);
  });

  it("reads the program once for two calls whose gate objects were built fresh, as the web builds one per request", async () => {
    const t = await setup();
    deploy(t, ELF);
    let programReads = 0;
    const chain = {
      ...t.deps.chain,
      getAccount: async (a: Address) => {
        if (a === CC_PROGRAM) programReads++;
        return t.deps.chain.getAccount(a);
      },
    };
    const ask = () =>
      preflightDraw({ player: t.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT }, {
        ...withHash(t, hashOf(ELF)),
        chain,
      } as AttestDeps);
    await ask();
    await ask();
    expect(programReads).toBe(1);
  });

  it("does not keep a read that failed: the next call reads again and passes once the program can be read", async () => {
    const t = await setup();
    const deps = withHash(t, hashOf(ELF));
    refused(await attestDraw(t.request, deps), "pnft-not-enabled");
    deploy(t, ELF);
    expect((await attestDraw(t.request, withHash(t, hashOf(ELF)))).ok).toBe(true);
  });

  it("reads the program once for the minutes it keeps the answer, and again after them", async () => {
    const t = await setup();
    deploy(t, ELF);
    const base = withHash(t, hashOf(ELF));
    let programReads = 0;
    let clock = 1_000;
    const deps = {
      ...base,
      chain: {
        ...base.chain,
        getAccount: async (a: Address) => {
          if (a === CC_PROGRAM) programReads++;
          return base.chain.getAccount(a);
        },
      },
      hashClock: () => clock,
    } as AttestDeps;
    await preflightDraw(
      { player: t.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
      deps,
    );
    await preflightDraw(
      { player: t.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
      deps,
    );
    expect(programReads).toBe(1);
    clock += 301;
    await preflightDraw(
      { player: t.player.address, principal: (20n * USDC).toString(), card: PNFT_MINT },
      deps,
    );
    expect(programReads).toBe(2);
  });
});

describe("whether pNFTs can be lent against right now, for the capabilities answer", () => {
  beforeEach(() => resetProgramHashCacheForTests());
  const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4]);

  it("is true while the rule set is at the reviewed revision and the program is the tested one", async () => {
    const t = await setup();
    expect(await pnftLendable(t.deps)).toBe("yes");
  });

  it("says no, which can be kept, when pNFTs are off or the latest revision is not the reviewed one", async () => {
    expect(await pnftLendable((await setup({ pnft: "off" })).deps)).toBe("no");
    const moved = await setup({ pnft: { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION + 1 } });
    expect(await pnftLendable(moved.deps)).toBe("no");
  });

  it("says unknown, to be asked again, when a read fails: the chain, the rule set account or the program", async () => {
    const down = await setup();
    down.state.failWith = new Error("rpc down");
    expect(await pnftLendable(down.deps)).toBe("unknown");
    const gone = await setup();
    gone.state.accounts.delete(FOUNDATION_RULE_SET_ADDRESS);
    expect(await pnftLendable(gone.deps)).toBe("unknown");
    const t = await setup();
    expect(
      await pnftLendable({
        ...t.deps,
        pnft: { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION, ccBuybackHash: "00".repeat(32) },
      }),
    ).toBe("unknown");
  });

  it("raises no alert, whatever it answers", async () => {
    const t = await setup({ pnft: { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION + 1 } });
    await pnftLendable(t.deps);
    await pnftLendable({ ...t.deps, pnft: { reviewedRuleSetRevision: 2, ccBuybackHash: "00".repeat(32) } });
    await new Promise((resolve) => setTimeout(resolve));
    expect(t.alerts).toEqual([]);
  });

  it("says no while the deployed cc_buyback is a different program, and yes when it is the tested one", async () => {
    const t = await setup();
    const data = address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w");
    const program = new Uint8Array(36);
    program[0] = 2;
    program.set(key(data), 4);
    const programData = new Uint8Array(45 + ELF.length);
    programData[0] = 3;
    programData.set(ELF, 45);
    t.state.accounts.set(CC_PROGRAM, { address: CC_PROGRAM, owner: UPGRADEABLE_LOADER, data: program });
    t.state.accounts.set(data, { address: data, owner: UPGRADEABLE_LOADER, data: programData });
    const gate = (hash: string): AttestDeps => ({
      ...t.deps,
      pnft: { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION, ccBuybackHash: hash },
    });
    expect(await pnftLendable(gate(createHash("sha256").update(ELF).digest("hex")))).toBe("yes");
    expect(await pnftLendable(gate("00".repeat(32)))).toBe("no");
  });
});
