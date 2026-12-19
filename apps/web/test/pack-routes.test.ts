import {
  AccountRole,
  type Address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { Network } from "@/lib/config";
import { SALES_PAUSED } from "@/lib/salePaused";
import { computeBudgetInstruction } from "@/lib/tokenSwap";
import { LIGHTHOUSE } from "@/server/checkout/walletAdditions";
import { messageHashOf } from "@/server/purchases/packTx";
import { createPackRoutes } from "@/server/purchases/routes";
import type { PurchaseService, Reply } from "@/server/purchases/service";
import { vaultApi } from "@/server/vaultApi";
import { MEMO, newPlayer, packFactory, signAs } from "./support/packs";

const asSale = <T extends { programAddress: unknown }>(ixs: T[]): T[] =>
  ixs.map((ix, i) =>
    i === 1 ? ({ ...ix, programAddress: MEMO, data: new TextEncoder().encode("sale") } as T) : ix,
  );

/** A plain sale as Collector Crypt issues it: the seller pays the fee and is its only signer. */
const plainSale = (seller: Address, instructions: Instruction[]) =>
  Buffer.from(
    getTransactionEncoder().encode(
      pipe(
        createTransactionMessage({ version: "legacy" }),
        (m) => setTransactionMessageFeePayer(seller, m),
        (m) =>
          setTransactionMessageLifetimeUsingBlockhash(
            {
              blockhash: "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash,
              lastValidBlockHeight: 1n,
            },
            m,
          ),
        (m) => appendTransactionMessageInstructions(instructions, m),
        (m) => compileTransaction(m),
      ),
    ),
  ).toString("base64");
/** Above the most Kasor issues: 20,000,000,000 micro-lamports over the test sale's 80,000 units is 1,600,000 lamports. */
const overpriced = computeBudgetInstruction(3, 20_000_000_000n);

type Call = { method: string; args: unknown[] };
type Refusal = { status: number; code: string; error: string };
type CheckoutGate = {
  beforeReserve: (session: unknown, packType: unknown, wallet: unknown) => Promise<Refusal | undefined>;
  bindPurchase: (
    session: string,
    purchaseId: string,
    created: boolean,
    packType: unknown,
  ) => Promise<Refusal | undefined>;
};

function setup(
  options: {
    paused?: string;
    /** Why new Packs alone are off, as the purchase server says it for a reservation. */
    newPacksOff?: string;
    configured?: boolean;
    upstream?: (url: string, body: string) => Response | Promise<Response>;
    reserveReply?: Reply;
    submitReply?: Reply;
    now?: () => number;
    checkout?: "off" | CheckoutGate;
    /** What the buyback's allowance reads as: absent, this server reads none. */
    allowance?: bigint | "unknown";
    network?: Network;
  } = {},
) {
  const calls: Call[] = [];
  const upstreamCalls: { url: string; body: string }[] = [];
  const reply =
    (method: string, r: Reply) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      return r;
    };
  const service = {
    network: "devnet",
    reserve: async (...args: unknown[]) =>
      reply(
        "reserve",
        options.reserveReply ?? { status: 200, body: { transaction: "tx", purchase: { id: "p1" } } },
      )(...args),
    submit: async (...args: unknown[]) =>
      reply("submit", options.submitReply ?? { status: 202, body: { purchase: { id: "p1" } } })(...args),
    cancel: reply("cancel", { status: 200, body: { purchase: { id: "p1" } } }),
    list: (wallet: string, before: unknown) => {
      calls.push({ method: "list", args: [wallet, before] });
      return { network: "devnet", wallet, seq: 7, purchases: [] };
    },
    isPurchase: () => false,
    byId: (id: string) => {
      calls.push({ method: "byId", args: [id] });
      return id === "a".repeat(32) ? { seq: 7, purchase: { id } } : undefined;
    },
  } as unknown as PurchaseService;
  const bound: { ref: unknown; wallet: string; purchaseId: string }[] = [];
  const routes = createPackRoutes({
    now: options.now,
    ...(options.allowance === undefined
      ? {}
      : {
          salePaused: async (price: bigint) =>
            options.allowance !== "unknown" && price > (options.allowance as bigint),
        }),
    bindReferral: (input) => bound.push(input),
    checkout:
      options.checkout === undefined
        ? undefined
        : () => (options.checkout === "off" ? undefined : (options.checkout as CheckoutGate)),
    network: options.network ?? "devnet",
    purchases: (use) =>
      options.paused
        ? { paused: options.paused, configured: options.configured }
        : options.newPacksOff && use === "reserve"
          ? { paused: options.newPacksOff, configured: true }
          : { service },
    vault: vaultApi({
      api: "https://cc.example",
      network: "devnet",
      partnerKey: async () => undefined,
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        upstreamCalls.push({ url: String(url), body: String(init?.body ?? "") });
        return options.upstream
          ? options.upstream(String(url), String(init?.body ?? ""))
          : new Response(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
      }) as typeof fetch,
    }),
  });
  return { routes, calls, upstreamCalls, service, bound };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/cc/x", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.1", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const get = (url: string) =>
  new Request(`http://localhost${url}`, { headers: { "x-forwarded-for": "10.0.0.1" } });

const accepted = {
  beforeReserve: async () => undefined,
  bindPurchase: async () => undefined,
};
const session = "c".repeat(32);

describe("the pack routes", () => {
  it("requires a checkout before a new Rip, even with a claimed funding source", async () => {
    const { routes, calls } = setup();
    for (const extra of [{}, { fundedBy: "loan" }, { checkout: null }]) {
      const response = await routes.cc(
        "generatePack",
        post({ playerAddress: "Ana", packType: "pokemon_25", ...extra }),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "TOKEN_REQUIRED" });
    }
    expect(calls).toEqual([]);
  });

  it("reserves through the service with the browser's holder key, never by forwarding the browser's body", async () => {
    const { routes, calls, upstreamCalls } = setup({ checkout: accepted });
    const res = await routes.cc(
      "generatePack",
      post(
        {
          playerAddress: "Ana",
          packType: "onepiece_50",
          price: "50000000",
          network: "devnet",
          attempt: "tap",
          checkout: session,
          turbo: true,
        },
        { "x-kasor-holder": "holder-key" },
      ),
    );
    expect(res.status).toBe(200);
    expect(calls).toEqual([
      {
        method: "reserve",
        args: [
          {
            playerAddress: "Ana",
            packType: "onepiece_50",
            price: "50000000",
            network: "devnet",
            attempt: "tap",
            holder: "holder-key",
          },
        ],
      },
    ]);
    expect(upstreamCalls).toEqual([]);
  });

  it("binds the browser's referral code to the Purchase it reserved (ticket 43), and nothing when it was refused", async () => {
    const body = {
      checkout: session,
      playerAddress: "Ana",
      packType: "onepiece_50",
      price: "50000000",
      network: "devnet",
      attempt: "tap",
    };
    const ok = setup({ checkout: accepted });
    await ok.routes.cc("generatePack", post({ ...body, ref: "cardsio" }, { "x-kasor-holder": "h" }));
    expect(ok.bound).toEqual([{ ref: "cardsio", wallet: "Ana", purchaseId: "p1" }]);
    const refused = setup({ checkout: accepted, reserveReply: { status: 409, body: { code: "HOLD_OPEN" } } });
    await refused.routes.cc("generatePack", post({ ...body, ref: "cardsio" }, { "x-kasor-holder": "h" }));
    expect(refused.bound).toEqual([]);
  });

  describe("a pack bought from a checkout window", () => {
    const SESSION = "c".repeat(32);
    const reservation = {
      playerAddress: "Ana",
      packType: "pokemon_25",
      price: "25000000",
      network: "devnet",
      checkout: SESSION,
    };
    const gate = (refuse?: { before?: Refusal; bind?: Refusal }) => {
      const seen: string[] = [];
      const checkout: CheckoutGate = {
        beforeReserve: async (session, packType, wallet) => {
          seen.push(`before ${session} ${packType} ${wallet}`);
          return refuse?.before;
        },
        bindPurchase: async (session, purchaseId, created, packType) => {
          seen.push(`bind ${session} ${purchaseId} ${created ? "created" : "replayed"} ${packType}`);
          return refuse?.bind;
        },
      };
      return { checkout, seen };
    };

    it("asks the session first, reserves, then binds the Purchase to it", async () => {
      const { checkout, seen } = gate();
      const { routes, calls } = setup({ checkout });
      const res = await routes.cc("generatePack", post(reservation, { "x-kasor-holder": "h1" }));
      expect(res.status).toBe(200);
      expect(seen).toEqual([`before ${SESSION} pokemon_25 Ana`, `bind ${SESSION} p1 created pokemon_25`]);
      expect(calls.map((c) => c.method)).toEqual(["reserve"]);
    });

    it("does not add a new referral to a checkout reserved without one when the buyer retries", async () => {
      const { checkout, seen } = gate();
      const { routes, bound } = setup({
        checkout,
        reserveReply: {
          status: 200,
          replayed: true,
          body: { transaction: "tx", purchase: { id: "p1" } },
        },
      });
      const response = await routes.cc(
        "generatePack",
        post({ ...reservation, ref: "later" }, { "x-kasor-holder": "h1" }),
      );
      expect(response.status).toBe(200);
      expect(seen).toContain(`bind ${SESSION} p1 replayed pokemon_25`);
      expect(bound).toEqual([]);
    });

    it("reserves nothing when the session refuses the pack", async () => {
      const before = { status: 400, code: "PACK_NOT_OFFERED", error: "This app does not offer this pack." };
      const { routes, calls } = setup({ checkout: gate({ before }).checkout });
      const res = await routes.cc("generatePack", post(reservation));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "PACK_NOT_OFFERED" });
      expect(calls).toEqual([]);
    });

    it("ends the hold it reserved when the session changed meanwhile, and hands back no transaction", async () => {
      const bind = {
        status: 409,
        code: "SESSION_CHANGED",
        error: "This checkout changed meanwhile. Try again.",
      };
      const { routes, calls } = setup({ checkout: gate({ bind }).checkout });
      const res = await routes.cc("generatePack", post(reservation, { "x-kasor-holder": "h1" }));
      expect(res.status).toBe(409);
      expect(await res.json()).not.toHaveProperty("transaction");
      expect(calls.map((c) => c.method)).toEqual(["reserve", "cancel"]);
      expect(calls[1]?.args[0]).toMatchObject({ id: "p1", holder: "h1", network: "devnet" });
    });

    it("leaves a replayed reservation alone when the session refuses it: an earlier request made it", async () => {
      const bind = {
        status: 409,
        code: "NOT_THIS_CHECKOUT",
        error: "This reservation was not made for this checkout.",
      };
      const { checkout, seen } = gate({ bind });
      const reserveReply: Reply = {
        status: 200,
        body: { transaction: "tx", purchase: { id: "p1" } },
        replayed: true,
      };
      const { routes, calls } = setup({ checkout, reserveReply });
      const res = await routes.cc("generatePack", post(reservation, { "x-kasor-holder": "h1" }));
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body).toMatchObject({ code: "NOT_THIS_CHECKOUT" });
      expect(body).not.toHaveProperty("transaction");
      expect(seen[1]).toBe(`bind ${SESSION} p1 replayed pokemon_25`);
      expect(calls.map((c) => c.method)).toEqual(["reserve"]);
    });

    it("sells no checkout pack on a server whose checkout is off", async () => {
      const { routes, calls } = setup({ checkout: "off" });
      const res = await routes.cc("generatePack", post(reservation));
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ code: "CHECKOUT_OFF" });
      expect(calls).toEqual([]);
    });
  });

  it("no longer forwards openPack, or anything it does not know", async () => {
    const { routes, upstreamCalls } = setup();
    expect((await routes.cc("openPack", post({ memo: "cc-1" }))).status).toBe(404);
    expect((await routes.cc("anything/else", post({}))).status).toBe(404);
    expect(upstreamCalls).toEqual([]);
  });

  it("sells no pack while purchases are paused, and says so", async () => {
    const { routes, upstreamCalls } = setup({ paused: "PURCHASE_DB_FILE is not set" });
    const reserve = await routes.cc("generatePack", post({}));
    expect(reserve.status).toBe(503);
    expect(await reserve.json()).toMatchObject({ code: "PACKS_PAUSED" });
    const submit = await routes.cc(
      "submitTransaction",
      post({ signedTransaction: "AAAA", network: "devnet" }),
    );
    expect(submit.status).toBe(503);
    expect((await routes.list(get("/api/purchases?wallet=Ana&network=devnet"))).status).toBe(503);
    expect(upstreamCalls).toEqual([]);
  });

  it("makes no new Pack while new Packs are off, and still takes a reserved Pack's payment and its reads", async () => {
    const { routes, calls } = setup({ newPacksOff: "CC_PARTNER_KEY is not set" });
    const reserve = await routes.cc("generatePack", post({ checkout: "s1", playerAddress: "Ana" }));
    expect(reserve.status).toBe(503);
    expect(await reserve.json()).toMatchObject({ code: "PACKS_PAUSED" });
    const submit = await routes.cc(
      "submitTransaction",
      post({ signedTransaction: "AAAA", network: "devnet" }),
    );
    expect(submit.status).toBe(202);
    expect((await routes.list(get("/api/purchases?wallet=Ana&network=devnet"))).status).toBe(200);
    expect(calls.map((c) => c.method)).toEqual(["submit", "list"]);
  });

  it("hands a submitted transaction to the service, which decides", async () => {
    const { routes, calls, upstreamCalls } = setup();
    const res = await routes.cc("submitTransaction", post({ signedTransaction: "AAAA", network: "devnet" }));
    expect(res.status).toBe(202);
    expect(calls[0]).toEqual({ method: "submit", args: [{ signedTransaction: "AAAA", network: "devnet" }] });
    expect(upstreamCalls).toEqual([]);
  });

  it("hands the service the Purchase a composed payment names, and never sends that payment to the vault", async () => {
    const { routes, calls, upstreamCalls } = setup();
    const body = { signedTransaction: "AAAA", network: "devnet", purchase: "p".repeat(32) };
    expect((await routes.cc("submitTransaction", post(body))).status).toBe(202);
    expect(calls[0]).toEqual({ method: "submit", args: [body] });
    expect(upstreamCalls).toEqual([]);
  });

  it("refuses a body over 16 KB and a body that is not JSON", async () => {
    const { routes, calls } = setup();
    expect(
      (await routes.cc("submitTransaction", post({ signedTransaction: "A".repeat(17_000) }))).status,
    ).toBe(413);
    expect((await routes.cc("submitTransaction", post("{not json"))).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("19: stops reading a body with no declared size once it passes 16 KB", async () => {
    const { routes, calls } = setup();
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        controller.enqueue(new TextEncoder().encode("x".repeat(8192)));
        if (sent > 200) controller.close();
      },
    });
    const request = new Request("http://localhost/api/cc/submitTransaction", {
      method: "POST",
      headers: { "x-forwarded-for": "10.0.0.9" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect((await routes.cc("submitTransaction", request)).status).toBe(413);
    expect(sent).toBeLessThan(10);
    expect(calls).toEqual([]);
  });

  it("limits reservations to 10 a minute from one address", async () => {
    const { routes } = setup({ checkout: accepted });
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++)
      statuses.push((await routes.cc("generatePack", post({ checkout: session }))).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
    const other = await routes.cc(
      "generatePack",
      post({ checkout: session }, { "x-forwarded-for": "10.0.0.2" }),
    );
    expect(other.status).toBe(200);
  });
});

describe("sales and Quotes through the same proxy", () => {
  it("forwards a Quote request and the bulk price read unchanged, byte for byte", async () => {
    const quote = '{"quote":{"price":"29750000"}}';
    const { routes, upstreamCalls } = setup({ upstream: () => new Response(quote, { status: 200 }) });
    const body = '{"playerAddress":"Ana","nftAddress":"Card","sellerProgram":"Custody"}';
    const res = await routes.cc("buyback", post(body));
    expect(await res.text()).toBe(quote);
    expect(upstreamCalls).toEqual([{ url: "https://cc.example/api/buyback", body }]);
    await routes.cc("buyback/available/bulk", post('{"nfts":["Card"]}'));
    expect(upstreamCalls[1]).toEqual({
      url: "https://cc.example/api/buyback/available/bulk",
      body: '{"nfts":["Card"]}',
    });
  });

  it("marks each Card the buyback's allowance cannot pay as paused, and leaves the rest as Collector Crypt sent them", async () => {
    const results = {
      results: [
        { nftAddress: "Cheap", available: true, amount: 40_000_000 },
        { nftAddress: "Dear", available: true, amount: "40000001" },
        { nftAddress: "Gone", available: false },
      ],
    };
    const { routes } = setup({
      allowance: 40_000_000n,
      upstream: () => new Response(JSON.stringify(results), { status: 200 }),
    });
    const res = await routes.cc("buyback/available/bulk", post('{"nftAddresses":["Cheap","Dear","Gone"]}'));
    expect(await res.json()).toEqual({
      results: [
        { nftAddress: "Cheap", available: true, amount: 40_000_000 },
        { nftAddress: "Dear", available: true, amount: "40000001", salePaused: true },
        { nftAddress: "Gone", available: false },
      ],
    });
    const unknown = setup({
      allowance: "unknown",
      upstream: () => new Response(JSON.stringify(results), { status: 200 }),
    });
    const unread = await unknown.routes.cc("buyback/available/bulk", post("{}"));
    expect(await unread.json()).toEqual(results);
  });

  it("refuses a holder's sale the allowance cannot pay, and still hands out a Custody Quote", async () => {
    const sale = { success: true, serializedTransaction: "AAAA", refundAmount: "40000001" };
    const { routes } = setup({
      allowance: 40_000_000n,
      upstream: () => new Response(JSON.stringify(sale), { status: 200 }),
    });
    const refused = await routes.cc("buyback", post({ playerAddress: "Ana", nftAddress: "Dear" }));
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ code: "SALES_PAUSED", error: SALES_PAUSED });
    const custody = await routes.cc(
      "buyback",
      post({ playerAddress: "Custody", nftAddress: "Dear", sellerProgram: "kasor" }),
    );
    expect(custody.status).toBe(200);
    const affordable = setup({
      allowance: 40_000_001n,
      upstream: () => new Response(JSON.stringify(sale), { status: 200 }),
    });
    const paid = await affordable.routes.cc("buyback", post({ playerAddress: "Ana", nftAddress: "Dear" }));
    expect(await paid.json()).toEqual(sale);
  });

  it("says the wallet changed a repriced buyback, logs what changed, and forwards nothing", async () => {
    const factory = await packFactory();
    const ana = await newPlayer();
    const sale = await factory.build(ana.address, { change: asSale });
    const other = await factory.build(ana.address, { change: asSale });
    const edited = await factory.build(ana.address, {
      blockhash: sale.blockhash,
      change: (ixs) => [...asSale(ixs).slice(0, -1), overpriced],
    });
    const signed = await signAs(ana, edited.transaction);
    const unknown = { code: "UNKNOWN_TRANSACTION", error: "This is not a transaction this server issued." };
    let at = 10_000_000;
    const offers = [sale, other];
    const { routes, upstreamCalls } = setup({
      now: () => at,
      submitReply: { status: 400, body: unknown },
      upstream: () => Response.json({ serializedTransaction: offers.shift()?.transaction }),
    });
    await routes.cc("buyback", post({}));
    await routes.cc("buyback", post({}));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => {
      warn.mockRestore();
    });
    const submit = async () => {
      const response = await routes.cc(
        "submitTransaction",
        post({ signedTransaction: signed, network: "devnet" }),
      );
      expect(response.status).toBe(400);
      expect(upstreamCalls).toHaveLength(2);
      return response.json();
    };
    expect(await submit()).toEqual({
      code: "WALLET_CHANGED",
      error: "Your wallet changed this sale before signing it, so Kasor did not send it. Nothing was sold.",
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const line = JSON.parse(warn.mock.calls[0][0]);
    expect(line).toMatchObject({
      level: "warn",
      msg: "checkout-message-mismatch",
      code: "WALLET_CHANGED",
      issuedMessageHash: messageHashOf(Buffer.from(sale.transaction, "base64")),
      refused: "the priority fee is above the most Kasor issues",
      keysEqual: true,
      blockhashEqual: true,
      nonBudgetInstructionsEqual: true,
    });
    expect(line.issued.instructions.at(-1).budget.value).toBe("20000");
    expect(line.signed.instructions.at(-1).budget.value).toBe("20000000000");
    expect(warn.mock.calls[0][0]).not.toContain(ana.address);
    at += 3_600_001;
    expect(await submit()).toEqual(unknown);
    expect(warn).toHaveBeenCalledTimes(2);
    const expired = JSON.parse(warn.mock.calls[1][0]);
    expect(expired).toMatchObject({
      code: "UNKNOWN_TRANSACTION",
      unavailable: "missing-offer",
      signed: line.signed,
    });
    expect(expired.issued).toBeUndefined();
  });

  it("forwards a plain sale the wallet signed with its own budget and guard's assertions, on mainnet only", async () => {
    const ana = await newPlayer();
    const [vault, usdc] = (await Promise.all([newPlayer(), newPlayer()])).map((p) => p.address);
    const sell: Instruction = {
      programAddress: MEMO,
      accounts: [
        { address: ana.address, role: AccountRole.WRITABLE_SIGNER },
        { address: usdc, role: AccountRole.WRITABLE },
        { address: vault, role: AccountRole.READONLY },
      ],
      data: new TextEncoder().encode("sale"),
    };
    const budget = [computeBudgetInstruction(2, 400_000n), computeBudgetInstruction(3, 25_399n)];
    const issued = plainSale(ana.address, [...budget, sell]);
    const assertion: Instruction = {
      programAddress: LIGHTHOUSE as Address,
      accounts: [{ address: ana.address, role: AccountRole.READONLY }],
      data: Uint8Array.of(6, 5, 3, 0),
    };
    const guarded = await signAs(
      ana,
      plainSale(ana.address, [
        computeBudgetInstruction(2, 460_000n),
        computeBudgetInstruction(3, 100_000n),
        sell,
        assertion,
      ]),
    );
    const sale = (network: Network) => {
      const submitted: string[] = [];
      const routes = setup({
        network,
        upstream: (url, body) => {
          if (url.endsWith("/buyback")) return Response.json({ serializedTransaction: issued });
          submitted.push(body);
          return Response.json({ signature: "sale-sig", confirmationStatus: "finalized" });
        },
      });
      const submit = async (signedTransaction: string) => {
        await routes.routes.cc("buyback", post({}));
        return routes.routes.cc("submitTransaction", post({ signedTransaction, network }));
      };
      return { ...routes, submitted, submit };
    };

    const mainnet = sale("mainnet");
    const sent = await mainnet.submit(guarded);
    expect(sent.status).toBe(200);
    expect(mainnet.submitted).toEqual([JSON.stringify({ signedTransaction: guarded })]);
    expect(mainnet.calls).toEqual([]);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => {
      warn.mockRestore();
    });
    const words = {
      code: "WALLET_CHANGED",
      error: "Your wallet changed this sale before signing it, so Kasor did not send it. Nothing was sold.",
    };
    const devnet = sale("devnet");
    const refused = await devnet.submit(guarded);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual(words);
    const transfer = await signAs(
      ana,
      plainSale(ana.address, [...budget, sell, { programAddress: MEMO, data: Uint8Array.of(1) }]),
    );
    const elsewhere = sale("mainnet");
    await elsewhere.routes.cc("buyback", post({}));
    const wrongNetwork = await elsewhere.routes.cc(
      "submitTransaction",
      post({ signedTransaction: transfer, network: "devnet" }),
    );
    expect(await wrongNetwork.json()).toMatchObject({ code: "WRONG_NETWORK" });
    const other = await mainnet.submit(transfer);
    expect(await other.json()).toEqual(words);
    expect(devnet.submitted).toEqual([]);
    expect(mainnet.submitted).toHaveLength(1);
    expect(warn.mock.calls.map(([line]) => JSON.parse(line).refused)).toEqual([
      "an added instruction is not a wallet guard's",
      "an added instruction is not a wallet guard's",
    ]);
  });

  it("says the wallet changed a sale Collector Crypt signed first, as its signature no longer covers it", async () => {
    const factory = await packFactory();
    const ana = await newPlayer();
    const sale = await factory.build(ana.address, { change: asSale });
    // Within the rule's bounds, but the fee payer signed the issued message, not this one.
    const repriced = await factory.build(ana.address, {
      blockhash: sale.blockhash,
      change: (ixs) => [...asSale(ixs).slice(0, -1), computeBudgetInstruction(3, 40_000n)],
    });
    // What a wallet would hand back: its change, still carrying the fee payer's signature of the issued message.
    const decode = (base64: string) => getTransactionDecoder().decode(Buffer.from(base64, "base64"));
    const changed = decode(repriced.transaction);
    const issuedSignature = decode(sale.transaction).signatures[factory.feePayer as Address];
    const handedBack = Buffer.from(
      getTransactionEncoder().encode({
        ...changed,
        signatures: { ...changed.signatures, [factory.feePayer]: issuedSignature },
      }),
    ).toString("base64");
    const { routes, upstreamCalls } = setup({
      upstream: () => Response.json({ serializedTransaction: sale.transaction }),
    });
    await routes.cc("buyback", post({}));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => {
      warn.mockRestore();
    });
    const response = await routes.cc(
      "submitTransaction",
      post({ signedTransaction: await signAs(ana, handedBack), network: "devnet" }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "WALLET_CHANGED" });
    expect(upstreamCalls).toHaveLength(1);
    expect(JSON.parse(warn.mock.calls[0][0]).refused).toBe("a signature does not cover the changed message");
  });

  it("evicts only the oldest diagnostic at 201 sales and still accepts its exact message", async () => {
    const factory = await packFactory();
    const ana = await newPlayer();
    const build = () => factory.build(ana.address, { change: asSale });
    const first = await build();
    const second = await build();
    let offer = first;
    const { routes } = setup({
      submitReply: { status: 400, body: { code: "UNKNOWN_TRANSACTION" } },
      upstream: (url) =>
        url.endsWith("/buyback")
          ? Response.json({ serializedTransaction: offer.transaction })
          : Response.json({ success: true }),
    });
    for (let i = 0; i < 201; i++) {
      offer = i === 0 ? first : i === 1 ? second : await build();
      expect((await routes.cc("buyback", post({}))).status).toBe(200);
    }
    const submit = async (transaction: string) =>
      routes.cc(
        "submitTransaction",
        post({
          signedTransaction: await signAs(ana, transaction),
          network: "devnet",
        }),
      );
    expect((await submit(first.transaction)).status).toBe(200);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    onTestFinished(() => {
      warn.mockRestore();
    });
    for (const { blockhash } of [first, second]) {
      const edited = await factory.build(ana.address, {
        blockhash,
        change: (ixs) => [...asSale(ixs).slice(0, -1), overpriced],
      });
      expect((await submit(edited.transaction)).status).toBe(400);
    }
    expect(warn.mock.calls).toHaveLength(2);
    expect(JSON.parse(warn.mock.calls[0][0])).toMatchObject({
      unavailable: "missing-offer",
      signed: { version: "legacy" },
    });
    expect(JSON.parse(warn.mock.calls[1][0]).issuedMessageHash).toBe(
      messageHashOf(Buffer.from(second.transaction, "base64")),
    );
  });

  it("forwards a signed sale only when this server issued it and every signature verifies", async () => {
    const factory = await packFactory();
    const ana = await newPlayer();
    const sale = await factory.build(ana.address, { change: asSale });
    const submitted: string[] = [];
    const { routes, calls } = setup({
      upstream: (url, body) => {
        if (url.endsWith("/buyback")) {
          return new Response(
            JSON.stringify({ success: true, serializedTransaction: sale.transaction, refundAmount: "1" }),
            {
              status: 200,
            },
          );
        }
        submitted.push(body);
        return new Response(
          JSON.stringify({ success: true, signature: "sale-sig", confirmationStatus: "finalized" }),
          {
            status: 200,
          },
        );
      },
    });
    const signed = await signAs(ana, sale.transaction);

    await routes.cc("submitTransaction", post({ signedTransaction: signed, network: "devnet" }));
    expect(calls.map((c) => c.method)).toEqual(["submit"]);
    expect(submitted).toEqual([]);

    await routes.cc("buyback", post({ playerAddress: ana.address, nftAddress: "Card" }));

    const unsigned = await routes.cc(
      "submitTransaction",
      post({ signedTransaction: sale.transaction, network: "devnet" }),
    );
    expect(unsigned.status).toBe(400);
    expect(submitted).toEqual([]);

    const ok = await routes.cc("submitTransaction", post({ signedTransaction: signed }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ signature: "sale-sig" });
    expect(submitted).toEqual([JSON.stringify({ signedTransaction: signed })]);

    const wrongNetwork = await routes.cc(
      "submitTransaction",
      post({ signedTransaction: signed, network: "mainnet" }),
    );
    expect(wrongNetwork.status).toBe(400);
  });

  it("S6: bytes that are a Purchase's go to the purchase service even if a buyback answer returned them", async () => {
    const factory = await packFactory();
    const ana = await newPlayer();
    const pack = await factory.build(ana.address);
    const forwarded: string[] = [];
    const { routes, calls, service } = setup({
      upstream: (url, body) => {
        if (url.endsWith("/buyback"))
          return new Response(JSON.stringify({ serializedTransaction: pack.transaction }), { status: 200 });
        forwarded.push(body);
        return new Response("{}", { status: 200 });
      },
    });
    (service as unknown as { isPurchase: () => boolean }).isPurchase = () => true;
    await routes.cc("buyback", post({}));
    await routes.cc(
      "submitTransaction",
      post({ signedTransaction: await signAs(ana, pack.transaction), network: "devnet" }),
    );
    expect(forwarded).toEqual([]);
    expect(calls.map((c) => c.method)).toEqual(["submit"]);
  });

  it("round 6, 6: bytes that carry a pack memo are never forwarded as a sale, even with the purchase file unreadable", async () => {
    const factory = await packFactory();
    const ana = await newPlayer();
    const pack = await factory.build(ana.address);
    const forwarded: string[] = [];
    const { routes } = setup({
      paused: "the purchase file could not be opened",
      configured: true,
      upstream: (url, body) => {
        if (url.endsWith("/buyback"))
          return new Response(JSON.stringify({ serializedTransaction: pack.transaction }), { status: 200 });
        forwarded.push(body);
        return new Response("{}", { status: 200 });
      },
    });
    await routes.cc("buyback", post({}));
    const res = await routes.cc(
      "submitTransaction",
      post({ signedTransaction: await signAs(ana, pack.transaction) }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "PACKS_PAUSED", pending: "unknown" });
    expect(forwarded).toEqual([]);
  });

  it("round 6, 21: a paused server says whether Purchases may be waiting in a file it cannot use", async () => {
    const none = setup({ paused: "PURCHASE_DB_FILE is not set" });
    expect(
      await (await none.routes.list(get("/api/purchases?wallet=Ana&network=devnet"))).json(),
    ).toMatchObject({ pending: "none" });
    const unknown = setup({ paused: "the purchase file could not be opened", configured: true });
    expect(
      await (await unknown.routes.list(get("/api/purchases?wallet=Ana&network=devnet"))).json(),
    ).toMatchObject({ pending: "unknown" });
  });

  it("still sells a Card while pack purchases are paused", async () => {
    const factory = await packFactory();
    const ana = await newPlayer();
    const sale = await factory.build(ana.address, { change: asSale });
    const { routes } = setup({
      paused: "PURCHASE_DB_FILE is not set",
      upstream: (url) =>
        new Response(
          JSON.stringify(
            url.endsWith("/buyback")
              ? { serializedTransaction: sale.transaction }
              : { success: true, signature: "s" },
          ),
          { status: 200 },
        ),
    });
    await routes.cc("buyback", post({}));
    const res = await routes.cc(
      "submitTransaction",
      post({ signedTransaction: await signAs(ana, sale.transaction) }),
    );
    expect(res.status).toBe(200);
  });
});

describe("reading purchases", () => {
  it("lists a wallet's purchases for this network only", async () => {
    const { routes, calls } = setup();
    const res = await routes.list(get("/api/purchases?wallet=Ana&network=devnet&before=1700000000000:abc"));
    expect(await res.json()).toEqual({ network: "devnet", wallet: "Ana", seq: 7, purchases: [] });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(calls[0]).toEqual({ method: "list", args: ["Ana", { deliveredAt: 1700000000000, id: "abc" }] });
    expect((await routes.list(get("/api/purchases?wallet=Ana&network=mainnet"))).status).toBe(400);
    expect((await routes.list(get("/api/purchases?network=devnet"))).status).toBe(400);
  });

  it("answers by id, 404 for an id it does not have, and never for a malformed one", async () => {
    const { routes, calls } = setup();
    const id = "a".repeat(32);
    expect(await (await routes.byId(id, get(`/api/purchases/${id}?network=devnet`))).json()).toEqual({
      seq: 7,
      purchase: { id },
    });
    expect((await routes.byId("b".repeat(32), get("/api/purchases/x?network=devnet"))).status).toBe(404);
    expect((await routes.byId("../etc", get("/api/purchases/x?network=devnet"))).status).toBe(404);
    expect((await routes.byId(id, get(`/api/purchases/${id}?network=mainnet`))).status).toBe(400);
    expect(calls.filter((c) => c.method === "byId").length).toBe(2);
  });

  it("cancels with the holder key from the header", async () => {
    const { routes, calls } = setup();
    const res = await routes.cancel(
      post({ id: "p1", network: "devnet" }, { "x-kasor-holder": "holder-key" }),
    );
    expect(res.status).toBe(200);
    expect(calls[0]).toEqual({
      method: "cancel",
      args: [{ id: "p1", network: "devnet", holder: "holder-key" }],
    });
  });
});

it("a valid checkout cannot add a Loan to an ordinary Rip", async () => {
  const { routes, calls } = setup({ checkout: accepted });
  const res = await routes.cc(
    "generatePack",
    post({
      checkout: session,
      playerAddress: "Ana",
      packType: "pokemon_25",
      fundedBy: { card: "So11111111111111111111111111111111111111112", loanNumber: "1" },
    }),
  );
  expect(res.status).toBe(403);
  expect(calls).toEqual([]);
});
