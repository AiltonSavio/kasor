import {
  AccountRole,
  type Address,
  type Blockhash,
  generateKeyPairSigner,
  type Instruction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { paymentIn } from "../src/lib/composedPayment";
import { composer, fitPackSwap, paymentShape } from "../src/lib/packOneApproval";
import type { SwapQuote } from "../src/lib/tokenSwap";
import { DEVNET_USDC, issuedPack } from "./support/issuedPack";

const BLOCKHASH = "3oEXRJPtoJbfxHgPPx7A1XAH38auGd7GdE2spxMprhNr" as Blockhash;
const quoteAt = (cap?: number): SwapQuote => ({
  mode: "ExactOut",
  spendMax: 1n,
  receiveMin: 22_000_000n,
  impact: 0,
  raw: { cap },
});

/** A swap that names `accounts` wallets nobody else in the transaction names. */
async function swapOf(accounts: number): Promise<Instruction> {
  const named = await Promise.all(Array.from({ length: accounts }, () => generateKeyPairSigner()));
  return {
    programAddress: named[0]?.address as Address,
    accounts: named.slice(1).map((signer) => ({ address: signer.address, role: AccountRole.WRITABLE })),
    data: new Uint8Array(40),
  };
}

const deps = (size: (quote: SwapQuote) => number) => ({
  swapInstructions: async (quote: SwapQuote) => ({
    instructions: [await swapOf(size(quote))],
    computeUnits: 100_000,
    unitPrice: 1000n,
    tables: [],
  }),
  loadLookupTables: async () => ({}),
  blockhash: async () => BLOCKHASH,
});

describe("one approval or two, decided when the quote is shown", () => {
  it("takes one approval when the swap fits beside the Pack's payment", async () => {
    const player = (await generateKeyPairSigner()).address;
    const asked: (number | undefined)[] = [];
    const fit = await fitPackSwap(
      { player, mint: DEVNET_USDC, price: 25_000_000n },
      async (cap) => {
        asked.push(cap);
        return quoteAt(cap);
      },
      deps(() => 6),
    );
    expect(fit).toMatchObject({ single: true, quote: { raw: { cap: 40 } } });
    expect(asked).toEqual([40]);
  });

  it("narrows the route until it fits", async () => {
    const player = (await generateKeyPairSigner()).address;
    const fit = await fitPackSwap(
      { player, mint: DEVNET_USDC, price: 25_000_000n },
      async (cap) => quoteAt(cap),
      deps((quote) => ((quote.raw as { cap: number }).cap > 24 ? 34 : 6)),
    );
    expect(fit).toMatchObject({ single: true, quote: { raw: { cap: 24 } } });
  });

  it("falls back to two approvals, on the unrestricted route, when no route fits", async () => {
    const player = (await generateKeyPairSigner()).address;
    const fit = await fitPackSwap(
      { player, mint: DEVNET_USDC, price: 25_000_000n },
      async (cap) => quoteAt(cap),
      deps(() => 34),
    );
    expect(fit).toMatchObject({ single: false, quote: { raw: { cap: undefined } } });
  });

  it("measures against a payment that composes at least as large as the vault's own", async () => {
    const pack = await issuedPack();
    const shape = await paymentShape(pack.player.address, DEVNET_USDC, 25_000_000n);
    const swap = [await swapOf(6)];
    const compose = composer(quoteAt(), pack.player.address, {
      ...deps(() => 6),
      swapInstructions: async () => ({
        instructions: swap,
        computeUnits: 100_000,
        unitPrice: 1000n,
        tables: [],
      }),
    });
    const [measured, real] = [await compose(shape), await compose(pack.bytes)];
    // the same swap and accounts; only the memo differs, and the shape's is the longer
    expect(measured.length).toBeGreaterThan(real.length);
  });

  it("keeps two approvals when the swap cannot be measured", async () => {
    const player = (await generateKeyPairSigner()).address;
    const fit = await fitPackSwap(
      { player, mint: DEVNET_USDC, price: 25_000_000n },
      async (cap) => quoteAt(cap),
      {
        ...deps(() => 6),
        swapInstructions: async () => {
          throw new Error("Jupiter is busy");
        },
      },
    );
    expect(fit).toMatchObject({ single: false, quote: { raw: { cap: undefined } } });
  });

  it("composes the swap in front of the issued payment for the wallet to sign once", async () => {
    const pack = await issuedPack();
    const compose = composer(
      quoteAt(),
      pack.player.address,
      deps(() => 6),
    );
    const found = paymentIn(await compose(pack.bytes));
    expect(found).toMatchObject({ ok: true, feePayer: pack.player.address, signers: [pack.player.address] });
    expect(found.ok && found.programs).toHaveLength(5);
  });
});
