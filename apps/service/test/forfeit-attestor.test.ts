import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { type AttestDeps, type AttestOutcome, type AttestRequest, attestDraw } from "../src/attestor";
import { memoryEmailStore } from "../src/email";
import {
  CARD,
  fakeCc,
  fakeChain,
  NOW,
  OPEN_GATES,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  UNSET_TREASURY,
  USDC,
  world,
} from "./support";

async function setup(options: Parameters<typeof world>[0] = {}, extra: Partial<AttestDeps> = {}) {
  const w = await world(options);
  let signs = 0;
  const attestor = {
    ...w.attestor,
    signTransactions: async (...args: Parameters<typeof w.attestor.signTransactions>) => {
      signs++;
      return w.attestor.signTransactions(...args);
    },
  };
  const deps: AttestDeps = {
    attestor,
    chain: fakeChain(w.state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
    ...OPEN_GATES,
    ...extra,
  };
  const request: AttestRequest = {
    card: CARD,
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote: REAL_QUOTE,
  };
  return { w, deps, request, signs: () => signs };
}

const reason = (outcome: AttestOutcome) => (outcome.ok ? "ok" : outcome.reason);

describe("the Treasury", () => {
  it("refuses a Draw while the Config's Treasury is not set, and signs nothing", async () => {
    const t = await setup({ config: { treasury: UNSET_TREASURY } });
    expect(await attestDraw(t.request, t.deps)).toMatchObject({
      ok: false,
      kind: "refused",
      reason: "treasury-not-set",
    });
    expect(t.signs()).toBe(0);
    expect(t.w.state.blockhashCalls).toBe(0);
  });

  it("signs when it is set", async () => {
    const t = await setup();
    expect(reason(await attestDraw(t.request, t.deps))).toBe("ok");
  });
});

describe("the cap counts forfeited principal", () => {
  const limits = async () => (await world()).state.config.limits;

  it("refuses with its own reason when only the forfeited principal pushes the total over the cap", async () => {
    // cap 1,000: 970 forfeited and unpaid, 20 open, 20 asked: 1,010
    const t = await setup({ config: { outstandingPrincipal: 20n * USDC, forfeitedUnpaid: 970n * USDC } });
    expect(await attestDraw(t.request, t.deps)).toMatchObject({
      ok: false,
      kind: "refused",
      reason: "above-total-cap-forfeited-principal",
    });
    expect(t.signs()).toBe(0);
  });

  it("passes at exactly the cap and refuses one base unit over it", async () => {
    const at = await setup({ config: { outstandingPrincipal: 0n, forfeitedUnpaid: 980n * USDC } });
    expect(reason(await attestDraw(at.request, at.deps))).toBe("ok");
    const over = await setup({ config: { outstandingPrincipal: 1n, forfeitedUnpaid: 980n * USDC } });
    expect(reason(await attestDraw(over.request, over.deps))).toBe("above-total-cap-forfeited-principal");
  });

  it("keeps the plain reason when the open principal alone is over the cap", async () => {
    const t = await setup({ config: { outstandingPrincipal: 981n * USDC, forfeitedUnpaid: 50n * USDC } });
    expect(reason(await attestDraw(t.request, t.deps))).toBe("above-total-cap");
  });

  it("five forfeited $200 Loans stop new Draws, and paying one back allows one more", async () => {
    const full = await setup({ config: { forfeitedUnpaid: 1_000n * USDC } });
    expect(reason(await attestDraw(full.request, full.deps))).toBe("above-total-cap-forfeited-principal");
    const afterRepaying = await setup({ config: { forfeitedUnpaid: 800n * USDC } });
    expect(reason(await attestDraw(afterRepaying.request, afterRepaying.deps))).toBe("ok");
    void limits;
  });
});

describe("the list of allowed wallets", () => {
  it("signs only for Players on the list, and refuses others with its own reason before reading anything", async () => {
    const t = await setup();
    const onList = { ...t.deps, allowedPlayers: [t.w.player.address] };
    expect(reason(await attestDraw(t.request, onList))).toBe("ok");
    const other = await setup();
    const offList = { ...other.deps, allowedPlayers: [t.w.player.address] };
    const outcome = await attestDraw(other.request, offList);
    expect(outcome).toMatchObject({ ok: false, kind: "refused", reason: "player-not-allowed" });
    expect(other.signs()).toBe(0);
    expect(other.w.state.blockhashCalls).toBe(0);
  });

  it("is open to everyone only when it says everyone, and an empty list lets nobody in", async () => {
    const t = await setup();
    expect(reason(await attestDraw(t.request, { ...t.deps, allowedPlayers: "everyone" }))).toBe("ok");
    const none = await attestDraw(t.request, { ...t.deps, allowedPlayers: [] });
    expect(none).toMatchObject({ ok: false, reason: "player-not-allowed" });
  });

  it("cannot be left out of the dependencies: the types refuse", async () => {
    const t = await setup();
    // @ts-expect-error the three gates are required, so silence cannot switch one off
    const missing: AttestDeps = { attestor: t.deps.attestor, chain: t.deps.chain, cc: t.deps.cc };
    expect(missing.attestor).toBe(t.deps.attestor);
  });
});

describe("the email left at the Draw", () => {
  const withStore = async () => {
    const store = memoryEmailStore();
    const t = await setup({}, { emails: store });
    return { ...t, store };
  };
  const attestorSignatureOf = (transaction: string, attestor: string) => {
    const decoded = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(transaction)));
    return decoded.signatures[attestor as never];
  };

  it("keeps the address pending, under the Attestor's own signature of the attested message", async () => {
    const t = await withStore();
    const outcome = await attestDraw({ ...t.request, email: "ana@example.com" }, t.deps);
    if (!outcome.ok) throw new Error(outcome.reason);
    const stored = await t.store.list();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      email: "ana@example.com",
      state: "pending",
      loanNumber: 2n,
      player: t.w.player.address,
    });
    // the key is the signature the Attestor put in the transaction the Player is to sign
    const signature = attestorSignatureOf(outcome.transaction, t.w.attestor.address);
    expect(signature).toBeTruthy();
    expect(getBase58Decoder().decode(signature as never)).toBe(stored[0]?.attestorSignature);
    // and until the Bot finds that transaction on chain nothing uses it
    expect(await t.store.get(CARD, 2n)).toBeNull();
  });

  it("keeps two attestations of one Loan apart when their messages differ, so a later one cannot replace the Player's own", async () => {
    const t = await withStore();
    const a = await attestDraw({ ...t.request, email: "ana@example.com" }, t.deps);
    const b = await attestDraw(
      { ...t.request, principal: (19n * USDC).toString(), email: "mallory@example.com" },
      t.deps,
    );
    expect(a.ok && b.ok).toBe(true);
    const emails = (await t.store.list()).map((r) => r.email).sort();
    expect(emails).toEqual(["ana@example.com", "mallory@example.com"]);
    expect(await t.store.get(CARD, 2n)).toBeNull();
  });

  it("keeps neither address when the very same message is attested for two addresses", async () => {
    const t = await withStore();
    await attestDraw({ ...t.request, email: "ana@example.com" }, t.deps);
    await attestDraw({ ...t.request, email: "mallory@example.com" }, t.deps);
    expect(await t.store.list()).toEqual([]);
  });

  it("keeps nothing when no address was left, or when the Draw was refused", async () => {
    const t = await withStore();
    await attestDraw(t.request, t.deps);
    expect(await t.store.list()).toEqual([]);
    const refused = await attestDraw({ ...t.request, principal: "1", email: "ana@example.com" }, t.deps);
    expect(refused.ok).toBe(false);
    expect(await t.store.list()).toEqual([]);
  });

  it("refuses an address that is not one, and one where no store is configured", async () => {
    const t = await withStore();
    for (const email of [
      "not an address",
      "a@b",
      `${"x".repeat(260)}@example.com`,
      "two@@example.com",
      "a b@example.com",
      "a,b@example.com",
      7,
    ]) {
      expect(reason(await attestDraw({ ...t.request, email } as never, t.deps))).toBe("invalid-request");
    }
    const none = await setup();
    expect(reason(await attestDraw({ ...none.request, email: "ana@example.com" }, none.deps))).toBe(
      "email-unavailable",
    );
    expect(none.signs()).toBe(0);
  });

  it("returns nothing signed when the address cannot be kept", async () => {
    const t = await withStore();
    const broken = {
      ...t.deps,
      emails: { ...t.store, put: async () => Promise.reject(new Error("disk full")) },
    };
    const outcome = await attestDraw({ ...t.request, email: "ana@example.com" }, broken);
    expect(outcome).toMatchObject({ ok: false, kind: "unavailable", reason: "email-store-unavailable" });
    expect((outcome as { transaction?: string }).transaction).toBeUndefined();
  });

  it("does not put the address in the result", async () => {
    const t = await withStore();
    const outcome = await attestDraw({ ...t.request, email: "ana@example.com" }, t.deps);
    expect(JSON.stringify(outcome, (_, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain(
      "ana@example.com",
    );
  });
});

describe("the totals the cap check read", () => {
  const totals = (outcome: AttestOutcome) => (outcome as { totals?: unknown }).totals;

  it("come back with a signed Draw, a cap refusal and a refusal of a wallet off the list", async () => {
    const config = { outstandingPrincipal: 20n * USDC, forfeitedUnpaid: 970n * USDC };
    const expected = {
      outstandingPrincipal: 20n * USDC,
      forfeitedUnpaid: 970n * USDC,
      maxOutstanding: 1_000n * USDC,
    };

    const capped = await setup({ config });
    expect(totals(await attestDraw(capped.request, capped.deps))).toEqual(expected);

    const fine = await setup({ config: { outstandingPrincipal: 0n, forfeitedUnpaid: 100n * USDC } });
    expect(totals(await attestDraw(fine.request, fine.deps))).toEqual({
      outstandingPrincipal: 0n,
      forfeitedUnpaid: 100n * USDC,
      maxOutstanding: 1_000n * USDC,
    });

    const listed = await setup({ config }, { allowedPlayers: [CARD as never] });
    const refusedOutcome = await attestDraw(listed.request, listed.deps);
    expect(refusedOutcome).toMatchObject({ ok: false, reason: "player-not-allowed" });
    expect(totals(refusedOutcome)).toEqual(expected);
    expect(listed.signs()).toBe(0);
  });

  it("are left out when the Config could not be read", async () => {
    const t = await setup();
    t.w.state.failWith = new Error("rpc down");
    expect(totals(await attestDraw(t.request, t.deps))).toBeUndefined();
  });
});
