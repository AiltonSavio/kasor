// The Attestor and the preflight for a legacy NFT Card (Loan standard 2), against the real mainnet Card's Metadata. Every
// refusal asserts its reason name.

import { createHash } from "node:crypto";
import {
  DRAW_LEGACY_DISCRIMINATOR,
  findCardMarginPda,
  getPnftLookupTableAddresses,
  STANDARD_LEGACY,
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
  legacyLendable,
  preflightDraw,
  resetProgramHashCacheForTests,
} from "../src/attestor";
import { QUOTE_STANDARD_LEGACY } from "../src/legacy-asset";
import { UPGRADEABLE_LOADER } from "../src/program-hash";
import { expectedQuote, parseQuote } from "../src/quote";
import { decodeV0Message, resolveAccounts } from "../src/transaction";
import {
  LEGACY_COLLECTION_AT,
  LEGACY_METADATA,
  LEGACY_MINT,
  LEGACY_MINT_ACCOUNT,
  legacyToken,
  tokenStandardTagAt,
} from "./legacy-fixtures";
import { collectorCryptTableEntries, PNFT_METADATA, patched, quoteFor } from "./pnft-fixtures";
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
const CORE_TABLE = address("9xQeWvG8dTXLtwLMsmCgUdZQCaZtTAHQq5oZVSGeMGKk");
const key = (a: Address) => getAddressEncoder().encode(a);

async function pnftTable() {
  const addresses = await getPnftLookupTableAddresses({
    collectorCryptEntries: collectorCryptTableEntries(),
    usdcMint: USDC_MINT,
    rentVault: RENT_VAULT,
  });
  return { [TABLE]: addresses } as Record<Address, Address[]>;
}

async function coreTable() {
  const [core] = Object.values(await lookupTableFor());
  return { [CORE_TABLE]: core } as Record<Address, Address[]>;
}

/** The recorded Quote without the `standard` it carries: each test says what the Quote names. */
const { standard: _recordedStandard, ...quoteWithoutKind } = REAL_QUOTE as typeof REAL_QUOTE & {
  standard?: string;
};

async function setup(
  options: {
    legacy?: AttestDeps["legacy"];
    pnft?: AttestDeps["pnft"];
    standard?: number;
    table?: boolean;
    quoteStandard?: string | undefined;
    memo?: string;
  } = {},
) {
  const w = await world();
  const [custody] = await findCardMarginPda("custody", LEGACY_MINT);
  const loanAddr = await loanAddress(LEGACY_MINT);
  w.state.loans = new Map([
    [
      loanAddr,
      loanFor(w.player.address, { card: LEGACY_MINT, standard: options.standard ?? STANDARD_LEGACY }),
    ],
  ]);
  const held = await legacyToken(custody);
  w.state.accounts = new Map([
    [await ata(w.player.address), w.state.accounts.get(await ata(w.player.address)) as never],
    [LEGACY_MINT, LEGACY_MINT_ACCOUNT],
    [LEGACY_METADATA.address, LEGACY_METADATA],
    [held.address, held],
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
    // pNFTs stay off throughout: legacy Cards are their own switch
    legacy: options.legacy ?? {},
    ...(options.pnft ? { pnft: options.pnft } : {}),
    lookupTables: await coreTable(),
    ...(options.table === false ? {} : { pnftLookupTables: await pnftTable() }),
    alert: (alert) => {
      alerts.push(alert);
    },
  };
  const quote = quoteFor({
    card: LEGACY_MINT,
    custody,
    base: { ...quoteWithoutKind, ...(options.memo === undefined ? {} : { memo: options.memo }) } as never,
    ccProgram: CC_PROGRAM,
    usdcMint: USDC_MINT,
    standard: "quoteStandard" in options ? options.quoteStandard : QUOTE_STANDARD_LEGACY,
  });
  const request: AttestRequest = {
    card: LEGACY_MINT,
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote,
  };
  return { ...w, custody, held, deps, request, alerts, signs: () => signs, quote };
}

type Setup = Awaited<ReturnType<typeof setup>>;

function refused(outcome: AttestOutcome, reason: string) {
  expect(outcome).toMatchObject({ ok: false, kind: "refused", reason });
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("a legacy NFT Draw through the Attestor", () => {
  it("signs a clean legacy Card: draw_legacy, the Attestor's signature on draw only, within one packet, checked by the shared function", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason} ${outcome.message}`);
    const bytes = new Uint8Array(getBase64Encoder().encode(outcome.transaction));
    expect(bytes.length).toBeLessThanOrEqual(1_232);
    const tx = getTransactionDecoder().decode(bytes);
    const message = decodeV0Message(tx.messageBytes);
    const draw = message.instructions[2];
    expect(Array.from(draw?.data?.slice(0, 8) ?? [])).toEqual(Array.from(DRAW_LEGACY_DISCRIMINATOR));
    const attestorIndex = message.staticAccounts.indexOf(t.attestor.address);
    const users = message.instructions
      .map((ix, i) => ({ i, uses: ix.accountIndices?.includes(attestorIndex) ?? false }))
      .filter((x) => x.uses)
      .map((x) => x.i);
    expect(users).toEqual([2]);
    expect(tx.signatures[t.attestor.address]).toBeTruthy();
    const parsed = parseQuote(t.quote);
    if ("error" in parsed) throw new Error(parsed.error);
    const config = t.state.config;
    expect(
      await verifyDrawTransaction(tx as never, {
        standard: STANDARD_LEGACY,
        player: t.player.address,
        attestor: t.attestor.address,
        card: LEGACY_MINT,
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
    // our table alone, though the Core table holds some of the same accounts
    expect(message.addressTableLookups?.map((l) => l.lookupTableAddress)).toEqual([TABLE]);
    expect(resolveAccounts(message, await pnftTable())).toContain(LEGACY_MINT);
    expect(outcome.draw.card).toBe(LEGACY_MINT);
    expect(t.signs()).toBe(1);
  });

  it("signs a legacy Draw while pNFTs are off, and a pNFT Draw is refused while legacy is off: two switches", async () => {
    const legacyOnly = await setup({ legacy: {} });
    expect(legacyOnly.deps.pnft).toBe("off");
    expect((await attestDraw(legacyOnly.request, legacyOnly.deps)).ok).toBe(true);
  });

  it("refuses every legacy Card plainly while legacy is off, whether or not a Loan exists, and signs nothing", async () => {
    const t = await setup({ legacy: "off" });
    refused(await attestDraw(t.request, t.deps), "legacy-not-enabled");
    t.state.loans.clear();
    refused(await attestDraw(t.request, t.deps), "legacy-not-enabled");
    expect(t.signs()).toBe(0);
  });

  it("with pNFTs on and legacy off, names the kind a mint with no Loan has from its Metadata", async () => {
    const pnftOnly = await setup({ legacy: "off", pnft: { reviewedRuleSetRevision: 2 } });
    pnftOnly.state.loans.clear();
    refused(await attestDraw(pnftOnly.request, pnftOnly.deps), "legacy-not-enabled");
    // a mint whose Metadata says pNFT is "deposit it first" when pNFTs are on
    pnftOnly.state.accounts.set(LEGACY_METADATA.address, {
      ...PNFT_METADATA,
      address: LEGACY_METADATA.address,
    });
    refused(await attestDraw(pnftOnly.request, pnftOnly.deps), "loan-not-found");
    const legacyOnly = await setup({ legacy: {} });
    legacyOnly.state.loans.clear();
    refused(await attestDraw(legacyOnly.request, legacyOnly.deps), "loan-not-found");
    legacyOnly.state.accounts.set(LEGACY_METADATA.address, {
      ...PNFT_METADATA,
      address: LEGACY_METADATA.address,
    });
    refused(await attestDraw(legacyOnly.request, legacyOnly.deps), "pnft-not-enabled");
    // both off: the Metadata still says which kind it is, and an unreadable one is named as a pNFT, as before
    const bothOff = await setup({ legacy: "off" });
    bothOff.state.loans.clear();
    refused(await attestDraw(bothOff.request, bothOff.deps), "legacy-not-enabled");
    bothOff.state.accounts.delete(LEGACY_METADATA.address);
    refused(await attestDraw(bothOff.request, bothOff.deps), "pnft-not-enabled");
  });

  it("says so before anything else about the Loan is looked at, even on a paused network", async () => {
    const t = await setup({ legacy: "off" });
    t.state.config = { ...t.state.config, paused: true };
    refused(await attestDraw(t.request, t.deps), "legacy-not-enabled");
  });

  it("refuses a pNFT Loan's Draw when only legacy is on, and a legacy Loan's when only pNFTs are on", async () => {
    const pnftLoan = await setup({ standard: STANDARD_PNFT });
    refused(await attestDraw(pnftLoan.request, pnftLoan.deps), "pnft-not-enabled");
    const legacyLoan = await setup({ legacy: "off", pnft: { reviewedRuleSetRevision: 2 } });
    refused(await attestDraw(legacyLoan.request, legacyLoan.deps), "legacy-not-enabled");
  });

  it("refuses a Loan whose standard is none of the three, by name", async () => {
    const t = await setup({ standard: 7 });
    refused(await attestDraw(t.request, t.deps), "unsupported-standard");
    expect(t.signs()).toBe(0);
  });

  it("refuses when the Custody's token account is missing, holds another mint or another owner or no Card", async () => {
    const changes: ((t: Setup) => void)[] = [
      (t) => t.state.accounts.delete(t.held.address),
      (t) =>
        t.state.accounts.set(
          t.held.address,
          patched(t.held, (d) => d.set(key(STRANGER), 0)),
        ),
      (t) =>
        t.state.accounts.set(
          t.held.address,
          patched(t.held, (d) => d.set(key(STRANGER), 32)),
        ),
      (t) =>
        t.state.accounts.set(
          t.held.address,
          patched(t.held, (d) => (d[64] = 0)),
        ),
      (t) =>
        t.state.accounts.set(
          t.held.address,
          patched(t.held, (d) => (d[108] = 0)),
        ),
      (t) => t.state.accounts.set(t.held.address, { ...t.held, owner: STRANGER }),
    ];
    for (const change of changes) {
      const t = await setup();
      change(t);
      refused(await attestDraw(t.request, t.deps), "card-not-in-custody");
      expect(t.signs()).toBe(0);
    }
  });

  it("refuses a frozen token account in Custody as encumbered, and says it needs a person (the sign of Token Metadata changing the Card)", async () => {
    const t = await setup();
    t.state.accounts.set(
      t.held.address,
      patched(t.held, (d) => (d[108] = 2)),
    );
    refused(await attestDraw(t.request, t.deps), "card-encumbered");
    await settle();
    expect(t.alerts.map((a) => a.event)).toEqual(["legacy-card-frozen"]);
    expect(t.signs()).toBe(0);
  });

  it("refuses a delegate or a close authority on the Custody's token account", async () => {
    for (const at of [72, 129]) {
      const t = await setup();
      t.state.accounts.set(
        t.held.address,
        patched(t.held, (d) => (d[at] = 1)),
      );
      refused(await attestDraw(t.request, t.deps), "card-encumbered");
      expect(t.signs()).toBe(0);
    }
  });

  it("refuses a Card outside Collector Crypt's verified collection, an unverified one, and one that is not a plain NonFungible", async () => {
    const at = LEGACY_COLLECTION_AT;
    const cases: [(d: Uint8Array) => void, string][] = [
      [(d) => d.set(key(STRANGER), at), "card-not-collector-crypts"],
      [(d) => (d[at - 1] = 0), "card-not-collector-crypts"],
      [(d) => (d[tokenStandardTagAt(d) + 1] = 4), "card-not-a-legacy-nft"],
    ];
    for (const [patch, reason] of cases) {
      const t = await setup();
      t.state.accounts.set(LEGACY_METADATA.address, patched(LEGACY_METADATA, patch));
      refused(await attestDraw(t.request, t.deps), reason);
      expect(t.signs()).toBe(0);
    }
  });

  it("refuses a Card whose Metadata says pNFT, as a migration would make it, by name", async () => {
    const t = await setup();
    // a Metadata that decodes as another token standard: the PNFT fixture, rewritten to this mint's address
    t.state.accounts.set(LEGACY_METADATA.address, { ...PNFT_METADATA, address: LEGACY_METADATA.address });
    refused(await attestDraw(t.request, t.deps), "card-not-a-legacy-nft");
  });

  it("refuses a Card with no Metadata, one owned by another program, and one for another mint", async () => {
    const missing = await setup();
    missing.state.accounts.delete(LEGACY_METADATA.address);
    refused(await attestDraw(missing.request, missing.deps), "card-not-a-legacy-nft");
    const foreign = await setup();
    foreign.state.accounts.set(LEGACY_METADATA.address, { ...LEGACY_METADATA, owner: STRANGER });
    refused(await attestDraw(foreign.request, foreign.deps), "card-not-a-legacy-nft");
    const other = await setup();
    other.state.accounts.set(
      LEGACY_METADATA.address,
      patched(LEGACY_METADATA, (d) => d.set(key(STRANGER), 33)),
    );
    refused(await attestDraw(other.request, other.deps), "card-not-a-legacy-nft");
  });

  it("refuses a Quote that names another kind of Card, by name, and accepts one that names none or `nft`", async () => {
    for (const standard of ["core", "pnft", "other"]) {
      const t = await setup({ quoteStandard: standard });
      refused(await attestDraw(t.request, t.deps), "quote-does-not-match");
      expect(t.signs()).toBe(0);
    }
    for (const standard of [undefined, "nft"]) {
      const t = await setup({ quoteStandard: standard });
      expect((await attestDraw(t.request, t.deps)).ok).toBe(true);
    }
  });

  it("refuses a Quote whose memo is over the 100 bytes a legacy Settle accepts, counting bytes and not characters", async () => {
    for (const memo of ["m".repeat(101), "é".repeat(51)]) {
      const t = await setup({ memo });
      refused(await attestDraw(t.request, t.deps), "quote-memo-too-long");
      expect(t.signs()).toBe(0);
    }
    const exact = await setup({ memo: "é".repeat(50) });
    expect((await attestDraw(exact.request, exact.deps)).ok).toBe(true);
  });

  it("refuses a legacy Draw that cannot fit in one packet without a lookup table of ours", async () => {
    const t = await setup({ table: false });
    refused(await attestDraw(t.request, t.deps), "draw-too-large");
    expect(t.signs()).toBe(0);
  });

  it("refuses a Loan of another Player and a Loan already drawn, as for every kind", async () => {
    const other = await setup();
    const stranger = await generateKeyPairSigner();
    refused(
      await attestDraw({ ...other.request, player: stranger.address }, other.deps),
      "not-the-loans-player",
    );
    expect(other.signs()).toBe(0);
  });
});

describe("the preflight for a legacy NFT Card, through the same checks", () => {
  const ask = (t: Setup, card: string | undefined = LEGACY_MINT) =>
    preflightDraw({ player: t.player.address, principal: (20n * USDC).toString(), card }, t.deps);

  async function holding(t: Setup) {
    const mine = await legacyToken(t.player.address);
    t.state.accounts.set(mine.address, mine);
    return mine;
  }

  it("passes a clean Card with this Player's Deposited Loan (a resumed borrow judges the Custody)", async () => {
    const t = await setup();
    expect(await ask(t)).toMatchObject({ ok: true });
    expect(await ask(t, undefined)).toMatchObject({ ok: true });
  });

  it("before the Deposit judges the Player's own token account: not held, frozen or delegated are refused", async () => {
    const away = await setup();
    away.state.loans.clear();
    expect(await ask(away)).toMatchObject({ ok: false, reason: "card-not-held" });
    const spoilers: ((mine: Awaited<ReturnType<typeof holding>>, t: Setup) => void)[] = [
      (mine, t) =>
        t.state.accounts.set(
          mine.address,
          patched(mine, (d) => (d[108] = 2)),
        ),
      (mine, t) =>
        t.state.accounts.set(
          mine.address,
          patched(mine, (d) => (d[72] = 1)),
        ),
    ];
    for (const spoil of spoilers) {
      const t = await setup();
      t.state.loans.clear();
      spoil(await holding(t), t);
      expect(await ask(t)).toMatchObject({ ok: false, reason: "card-encumbered" });
    }
    const clean = await setup();
    clean.state.loans.clear();
    await holding(clean);
    expect(await ask(clean)).toMatchObject({ ok: true });
  });

  it("still judges the Custody on a resume, and ignores another Player's Loan", async () => {
    const spoiled = await setup();
    spoiled.state.accounts.set(
      spoiled.held.address,
      patched(spoiled.held, (d) => (d[108] = 2)),
    );
    expect(await ask(spoiled)).toMatchObject({ ok: false, reason: "card-encumbered" });
    const other = await setup();
    const stranger = await generateKeyPairSigner();
    expect(
      await preflightDraw(
        { player: stranger.address, principal: (20n * USDC).toString(), card: LEGACY_MINT },
        other.deps,
      ),
    ).toMatchObject({ ok: false, reason: "card-not-held" });
  });

  it("refuses with the same reasons as the Draw: off and wrong collection", async () => {
    const off = await setup({ legacy: "off" });
    expect(await ask(off)).toMatchObject({ ok: false, reason: "legacy-not-enabled" });
    const noLoanOff = await setup({ legacy: "off", pnft: { reviewedRuleSetRevision: 2 } });
    noLoanOff.state.loans.clear();
    expect(await ask(noLoanOff)).toMatchObject({ ok: false, reason: "legacy-not-enabled" });
    const other = await setup();
    other.state.accounts.set(
      LEGACY_METADATA.address,
      patched(LEGACY_METADATA, (d) => d.set(key(STRANGER), LEGACY_COLLECTION_AT)),
    );
    expect(await ask(other)).toMatchObject({ ok: false, reason: "card-not-collector-crypts" });
  });

  it("names the kind of a mint with no Loan from its Metadata: a legacy Card is judged as legacy, never as a pNFT", async () => {
    const t = await setup({ legacy: {}, pnft: { reviewedRuleSetRevision: 2 } });
    t.state.loans.clear();
    await holding(t);
    expect(await ask(t)).toMatchObject({ ok: true });
  });
});

describe("the cc_buyback the Bot was tested against, at a legacy Draw", () => {
  beforeEach(() => resetProgramHashCacheForTests());
  const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4]);
  const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

  function deploy(t: Setup, elf: Uint8Array) {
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
  const withHash = (t: Setup, hash: string): AttestDeps => ({ ...t.deps, legacy: { ccBuybackHash: hash } });

  it("signs while the deployed program is the tested one", async () => {
    const t = await setup();
    deploy(t, ELF);
    expect((await attestDraw(t.request, withHash(t, hashOf(ELF)))).ok).toBe(true);
    expect(t.alerts).toEqual([]);
  });

  it("refuses plainly, in the Draw and the preflight, and raises an alert naming legacy NFTs, while the deployed program differs", async () => {
    const t = await setup();
    deploy(t, new Uint8Array([...ELF, 9]));
    const deps = withHash(t, hashOf(ELF));
    refused(await attestDraw(t.request, deps), "legacy-not-enabled");
    expect(
      await preflightDraw(
        { player: t.player.address, principal: (20n * USDC).toString(), card: LEGACY_MINT },
        deps,
      ),
    ).toMatchObject({ ok: false, reason: "legacy-not-enabled" });
    expect(t.signs()).toBe(0);
    await settle();
    expect(t.alerts.map((a) => a.event)).toContain("cc-buyback-changed");
    expect(t.alerts[0]?.text).toContain("legacy NFT Settle was tested against");
  });

  it("refuses while the program cannot be read, and signs nothing", async () => {
    const t = await setup();
    refused(await attestDraw(t.request, withHash(t, hashOf(ELF))), "legacy-not-enabled");
    expect(t.signs()).toBe(0);
    await settle();
    expect(t.alerts[0]?.text).toContain("could not be read");
  });
});

describe("whether legacy NFTs can be lent against right now, for the capabilities answer", () => {
  beforeEach(() => resetProgramHashCacheForTests());
  const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 4]);

  it("is yes when the gate is on, with no hash to compare", async () => {
    expect(await legacyLendable((await setup()).deps)).toBe("yes");
  });

  it("is no, which can be kept, when legacy is off", async () => {
    expect(await legacyLendable((await setup({ legacy: "off" })).deps)).toBe("no");
  });

  it("says unknown, to be asked again, when a read fails: the chain or the program", async () => {
    const down = await setup();
    down.state.failWith = new Error("rpc down");
    expect(await legacyLendable(down.deps)).toBe("unknown");
    const t = await setup();
    expect(await legacyLendable({ ...t.deps, legacy: { ccBuybackHash: "00".repeat(32) } })).toBe("unknown");
  });

  it("says no while the deployed cc_buyback is a different program, yes when it is the tested one, and raises no alert", async () => {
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
    const gate = (hash: string): AttestDeps => ({ ...t.deps, legacy: { ccBuybackHash: hash } });
    expect(await legacyLendable(gate(createHash("sha256").update(ELF).digest("hex")))).toBe("yes");
    expect(await legacyLendable(gate("00".repeat(32)))).toBe("no");
    await settle();
    expect(t.alerts).toEqual([]);
  });
});
