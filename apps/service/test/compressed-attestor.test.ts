import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type CompressedCard,
  DRAW_COMPRESSED_DISCRIMINATOR,
  findKasorPda,
  getCompressedLookupTableAddresses,
  quoteStandardName,
  readCompressedCard,
  STANDARD_COMPRESSED,
  verifyDrawTransaction,
} from "@kasor/sdk";
import {
  type Address,
  address,
  getBase64Encoder,
  getTransactionDecoder,
  type KeyPairSigner,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  type AttestDeps,
  type AttestOutcome,
  type AttestorAlert,
  type AttestRequest,
  attestDraw,
  preflightDraw,
} from "../src/attestor";
import { standardLending } from "../src/card-lendability";
import { expectedQuote, parseQuote } from "../src/quote";
import { decodeV0Message } from "../src/transaction";
import { collectorCryptTableEntries, quoteFor } from "./pnft-fixtures";
import {
  ata,
  CC_PROGRAM,
  COLLECTION,
  collectionAccount,
  fakeCc,
  fakeChain,
  loanAddress,
  loanFor,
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

const das = (name: string) =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../../programs/kasor/tests/fixtures/cnft/${name}.json`, import.meta.url)),
      "utf8",
    ),
  ).result;

/** Leaf 161 of Collector Crypt's devnet tree as the DAS API read it, held by `holder` now. */
function leafHeldBy(holder: Address, over: Partial<CompressedCard> = {}): CompressedCard {
  const read = readCompressedCard(das("das_get_asset"), das("das_get_asset_proof"), {
    depth: 20,
    canopyDepth: 14,
  });
  if (!read) throw new Error("the fixture's DAS answers do not read");
  return { ...read, owner: holder, delegate: holder, ...over };
}

const CARD = leafHeldBy(STRANGER).card;
const { standard: _recordedStandard, ...quoteWithoutKind } = REAL_QUOTE as typeof REAL_QUOTE & {
  standard?: string;
};

async function compressedTable() {
  const addresses = await getCompressedLookupTableAddresses({
    collectorCryptEntries: collectorCryptTableEntries(),
    usdcMint: USDC_MINT,
    rentVault: RENT_VAULT,
    destinations: [address(REAL_QUOTE.destinationOwner)],
  });
  return { [TABLE]: addresses } as Record<Address, Address[]>;
}

async function setup(
  options: { compressed?: AttestDeps["compressed"]; quoteStandard?: string | undefined; memo?: string } = {},
) {
  const w = await world();
  const [custody] = await findKasorPda("custody", CARD);
  w.state.loans = new Map([
    [await loanAddress(CARD), loanFor(w.player.address, { card: CARD, standard: STANDARD_COMPRESSED })],
  ]);
  w.state.accounts = new Map([
    [await ata(w.player.address), w.state.accounts.get(await ata(w.player.address)) as never],
    [COLLECTION, collectionAccount()],
  ]);
  w.state.compressed = new Map([[CARD, leafHeldBy(custody)]]);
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
    compressed: options.compressed ?? {},
    compressedLookupTables: await compressedTable(),
    alert: (alert) => {
      alerts.push(alert);
    },
  };
  const quote = quoteFor({
    card: CARD,
    custody,
    base: { ...quoteWithoutKind, ...(options.memo === undefined ? {} : { memo: options.memo }) } as never,
    ccProgram: CC_PROGRAM,
    usdcMint: USDC_MINT,
    standard: "quoteStandard" in options ? options.quoteStandard : quoteStandardName("compressed"),
  });
  const request: AttestRequest = {
    card: CARD,
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote,
  };
  return { ...w, custody, deps, request, alerts, signs: () => signs, quote };
}

function refused(outcome: AttestOutcome, reason: string) {
  expect(outcome).toMatchObject({ ok: false, kind: "refused", reason });
}

describe("a compressed Card's Draw through the Attestor", () => {
  it("signs a Card its Custody holds: draw_compressed within one packet, checked by the shared function", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason} ${outcome.message}`);
    const bytes = new Uint8Array(getBase64Encoder().encode(outcome.transaction));
    expect(bytes.length).toBeLessThanOrEqual(1_232);
    const tx = getTransactionDecoder().decode(bytes);
    const message = decodeV0Message(tx.messageBytes);
    expect(Array.from(message.instructions[2]?.data?.slice(0, 8) ?? [])).toEqual(
      Array.from(DRAW_COMPRESSED_DISCRIMINATOR),
    );
    const parsed = parseQuote(t.quote);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(
      await verifyDrawTransaction(tx as never, {
        standard: STANDARD_COMPRESSED,
        player: t.player.address,
        attestor: t.attestor.address,
        card: CARD,
        ccPolicy: t.state.config.ccPolicy,
        usdcMint: t.state.config.usdcMint,
        principal: 20n * USDC,
        expectedLoanNumber: 2n,
        termsVersion: 3,
        maxFee: 200_000n,
        minDeadline: NOW + 900n,
        windowEnd: REAL_WINDOW_END,
        quote: expectedQuote(parsed.quote),
        lookupTables: await compressedTable(),
      }),
    ).toEqual({ ok: true });
    expect(message.addressTableLookups?.map((l) => l.lookupTableAddress)).toEqual([TABLE]);
    expect(outcome.draw.card).toBe(CARD);
    expect(t.signs()).toBe(1);
  });

  it("refuses every compressed Card plainly while compressed Cards are off, with or without a Loan", async () => {
    const t = await setup({ compressed: "off" });
    refused(await attestDraw(t.request, t.deps), "compressed-not-enabled");
    t.state.loans.clear();
    refused(await attestDraw(t.request, t.deps), "compressed-not-enabled");
    const on = await setup();
    on.state.loans.clear();
    refused(await attestDraw(on.request, on.deps), "loan-not-found");
    expect(t.signs() + on.signs()).toBe(0);
  });

  it("lends only against a leaf its Custody holds, unencumbered, in Collector Crypt's tree and collection", async () => {
    const cases: [string, Partial<CompressedCard>, string][] = [
      ["held by someone else", { owner: STRANGER, delegate: STRANGER }, "card-not-in-custody"],
      ["with a delegate", { delegate: STRANGER }, "card-encumbered"],
      ["frozen or non-transferable", { locked: true }, "card-encumbered"],
      ["in another collection", { collection: STRANGER }, "card-not-collector-crypts"],
      ["in another tree", { tree: STRANGER }, "card-not-collector-crypts"],
    ];
    for (const [what, over, reason] of cases) {
      const t = await setup();
      t.state.compressed?.set(CARD, leafHeldBy(t.custody, over));
      const outcome = await attestDraw(t.request, t.deps);
      expect(outcome, what).toMatchObject({ ok: false, reason });
      expect(t.signs(), what).toBe(0);
    }
    const unread = await setup();
    unread.state.compressed?.set(CARD, null);
    refused(await attestDraw(unread.request, unread.deps), "card-not-in-custody");
  });

  it("refuses while Collector Crypt has frozen its whole collection, which the leaf does not show", async () => {
    const t = await setup();
    t.state.accounts.set(COLLECTION, collectionAccount(true));
    refused(await attestDraw(t.request, t.deps), "card-encumbered");
    t.state.accounts.delete(COLLECTION);
    refused(await attestDraw(t.request, t.deps), "card-encumbered");
    expect(t.signs()).toBe(0);
  });

  it("alerts a person when a Card in Custody is found frozen or locked", async () => {
    const t = await setup();
    t.state.compressed?.set(CARD, leafHeldBy(t.custody, { locked: true }));
    refused(await attestDraw(t.request, t.deps), "card-encumbered");
    await new Promise((resolve) => setTimeout(resolve));
    expect(t.alerts.map((a) => a.event)).toEqual(["compressed-card-locked"]);
  });

  it("answers unavailable, not refused, when the DAS API cannot be asked", async () => {
    const t = await setup();
    t.state.compressedFailWith = new Error("DAS 503");
    expect(await attestDraw(t.request, t.deps)).toMatchObject({
      ok: false,
      kind: "unavailable",
      reason: "chain-unreachable",
    });
  });

  it("refuses a Quote that names another kind of Card, or whose memo the compressed Settle cannot carry", async () => {
    const other = await setup({ quoteStandard: "core" });
    refused(await attestDraw(other.request, other.deps), "quote-does-not-match");
    const unnamed = await setup({ quoteStandard: undefined });
    expect((await attestDraw(unnamed.request, unnamed.deps)).ok).toBe(true);
    const long = await setup({ memo: "m".repeat(101) });
    refused(await attestDraw(long.request, long.deps), "quote-memo-too-long");
  });

  it("refuses to Draw without our compressed lookup table, which a compressed Draw cannot fit without", async () => {
    const t = await setup();
    const { compressedLookupTables: _table, ...without } = t.deps;
    refused(await attestDraw(t.request, without), "draw-too-large");
  });
});

describe("the preflight of a compressed Card before its Deposit", () => {
  const ask = (t: Awaited<ReturnType<typeof setup>>) =>
    preflightDraw(
      {
        player: t.player.address,
        card: CARD,
        principal: (20n * USDC).toString(),
        price: REAL_PRICE.toString(),
      },
      t.deps,
    );

  it("passes a Card the Player holds, and refuses one held elsewhere, listed, or while compressed Cards are off", async () => {
    const t = await setup();
    t.state.loans.clear();
    t.state.compressed?.set(CARD, leafHeldBy(t.player.address));
    expect(await ask(t)).toMatchObject({ ok: true });
    t.state.compressed?.set(CARD, leafHeldBy(STRANGER));
    expect(await ask(t)).toMatchObject({ ok: false, reason: "card-not-held" });
    t.state.compressed?.set(CARD, leafHeldBy(t.player.address, { delegate: STRANGER }));
    expect(await ask(t)).toMatchObject({ ok: false, reason: "card-encumbered" });
    const off = await setup({ compressed: "off" });
    off.state.loans.clear();
    off.state.compressed?.set(CARD, leafHeldBy(off.player.address));
    expect(await ask(off)).toMatchObject({ ok: false, reason: "compressed-not-enabled" });
  });

  it("reads the Card from the DAS API when someone has sent lamports to its address", async () => {
    const t = await setup();
    t.state.loans.clear();
    t.state.compressed?.set(CARD, leafHeldBy(t.player.address));
    t.state.accounts.set(CARD, {
      address: CARD,
      owner: address("11111111111111111111111111111111"),
      data: new Uint8Array(),
    });
    expect(await ask(t)).toMatchObject({ ok: true });
  });

  it("checks a Deposited Loan's Card in Custody and refuses it when its leaf cannot be found", async () => {
    const t = await setup();
    expect(await ask(t)).toMatchObject({ ok: true });
    t.state.compressed?.clear();
    expect(await ask(t)).toMatchObject({ ok: false, reason: "card-not-in-custody" });
  });
});

describe("whether compressed Cards can be lent against now, for the app's capabilities", () => {
  it("says no while the switch is off or the chain reads no compressed Card, yes when on, unknown when unread", async () => {
    const t = await setup();
    expect(await standardLending("compressed", { ...t.deps, compressed: "off" })).toBe("no");
    const { compressedCard: _reader, ...noDas } = t.deps.chain;
    expect(await standardLending("compressed", { ...t.deps, chain: noDas })).toBe("no");
    expect(await standardLending("compressed", t.deps)).toBe("yes");
    t.state.failWith = new Error("RPC down");
    expect(await standardLending("compressed", t.deps)).toBe("unknown");
  });
});

describe("with compressed Cards off, an RPC that answers no DAS call", () => {
  it("changes nothing: an address with no account is still no Card, and a missing Loan still a missing Loan", async () => {
    const t = await setup({ compressed: "off" });
    t.state.loans.clear();
    t.state.compressedFailWith = new Error("Method not found");
    refused(await attestDraw(t.request, t.deps), "loan-not-found");
    expect(
      await preflightDraw(
        {
          player: t.player.address,
          card: CARD,
          principal: (20n * USDC).toString(),
          price: REAL_PRICE.toString(),
        },
        t.deps,
      ),
    ).toMatchObject({ ok: false, reason: "unsupported-standard" });
  });
});
