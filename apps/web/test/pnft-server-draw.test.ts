// The browser's check, run on a pNFT Draw the Attestor itself built with two tables at distinct addresses: the Core table
// and ours hold many of the same accounts, so a Draw compressed with the wrong one is refused by the browser, which knows
// only ours. The service's own tests run the SDK's function; this runs the web's `checkDrawTransaction`.
import { findCardMarginPda, getPnftLookupTableAddresses, STANDARD_PNFT } from "@card-margin/sdk";
import { type Address, address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { attestDraw } from "../../service/src/attestor";
import { parseQuote } from "../../service/src/quote";
import {
  collectorCryptTableEntries,
  custodyHolds,
  DEVNET_REVIEWED_REVISION,
  FOUNDATION_RULE_SET_ADDRESS,
  PNFT_METADATA,
  PNFT_MINT,
  PNFT_MINT_ACCOUNT,
  PNFT_RULE_SET,
  quoteFor,
} from "../../service/test/pnft-fixtures";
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
} from "../../service/test/support";
import { checkDrawTransaction, DRAW_TERMS_VERSION } from "../src/lib/drawCheck";

const OURS = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
const CORE = address("9xQeWvG8dTXLtwLMsmCgUdZQCaZtTAHQq5oZVSGeMGKk");
const RENT_VAULT = address("HypwMQDGznHy2h3mTwkTAViCnT11TxAFti1dpWeV4Vyk");

async function tables() {
  const ours = {
    [OURS]: await getPnftLookupTableAddresses({
      collectorCryptEntries: collectorCryptTableEntries(),
      usdcMint: USDC_MINT,
      rentVault: RENT_VAULT,
    }),
  } as Record<Address, Address[]>;
  const [core] = Object.values(await lookupTableFor());
  return { ours, core: { [CORE]: core } as Record<Address, Address[]> };
}

async function serverDraw() {
  const w = await world();
  const [custody] = await findCardMarginPda("custody", PNFT_MINT);
  w.state.loans = new Map([
    [await loanAddress(PNFT_MINT), loanFor(w.player.address, { card: PNFT_MINT, standard: STANDARD_PNFT })],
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
  const t = await tables();
  const quote = quoteFor({
    card: PNFT_MINT,
    custody,
    base: REAL_QUOTE as never,
    ccProgram: CC_PROGRAM,
    usdcMint: USDC_MINT,
    standard: "pnft",
  });
  const outcome = await attestDraw(
    {
      card: PNFT_MINT,
      player: w.player.address,
      principal: (20n * USDC).toString(),
      termsVersion: DRAW_TERMS_VERSION,
      maxFee: "200000",
      minDeadline: (NOW + 900n).toString(),
      quote,
    },
    {
      attestor: w.attestor,
      chain: fakeChain(w.state),
      cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
      now: () => NOW,
      ...OPEN_GATES,
      pnft: { reviewedRuleSetRevision: DEVNET_REVIEWED_REVISION },
      legacy: "off",
      lookupTables: t.core,
      pnftLookupTables: t.ours,
      alert: () => undefined,
    },
  );
  if (!outcome.ok) throw new Error(`refused: ${outcome.reason} ${outcome.message}`);
  const parsed = parseQuote(quote);
  if ("error" in parsed) throw new Error(parsed.error);
  return { w, outcome, quote, t };
}

describe("the browser's check on a pNFT Draw the Attestor built", () => {
  it("accepts it with our table alone, the table the browser loads", async () => {
    const { w, outcome, quote, t } = await serverDraw();
    const config = w.state.config;
    const check = (lookupTables: Record<Address, Address[]>) =>
      checkDrawTransaction(
        outcome.transaction,
        {
          player: w.player.address,
          card: PNFT_MINT,
          termsVersion: DRAW_TERMS_VERSION,
          maxFee: 200_000n,
          minDeadline: NOW + 900n,
          principal: 20n * USDC,
          loanNumber: 2n,
          windowEnd: REAL_WINDOW_END,
          quote: quote as never,
        },
        {
          config: { attestor: w.attestor.address, ccPolicy: config.ccPolicy, usdcMint: config.usdcMint },
          lookupTables,
          collection: PNFT_MINT,
          standard: "pnft",
        },
      );
    expect(await check(t.ours)).toEqual({ ok: true });
    // the Core table alone, at its own address, is not the table the Draw names
    expect(await check(t.core)).toMatchObject({ ok: false, field: "lookupTable" });
  });
});
