import { CheckoutRefused, type IssuedSwap } from "@/lib/checkout/api";
import type { PublicSessionView } from "@/lib/checkout/session";
import type { CheckoutPorts } from "@/lib/checkoutRun/ports";

export const offer = {
  buyback: 31_000_000n,
  about: { amount: 163_400_000_000n, decimals: 5 },
  symbol: "BONK",
};
export const revealed: PublicSessionView = {
  id: "pack",
  kind: "public",
  source: "direct",
  state: "revealed",
  packs: [],
  wallet: "Ana",
  destination: "mint",
  card: { address: "otter", name: "Otter", imageUrl: null },
};
export const sold: PublicSessionView = {
  ...revealed,
  state: "sold",
  sale: { signature: "signature", amount: String(offer.buyback) },
};
export function checkoutPorts(initial = revealed) {
  const log: string[] = [];
  const requests: unknown[] = [];
  const post = (id: string, move: string, body: unknown) =>
    requests.push(["POST", `/api/checkout/sessions/${id}/${move}`, body]);
  const get = () => requests.push(["GET", `/api/checkout/sessions/${session.id}`]);
  let session = initial;
  let id: string | undefined = initial.id;
  let chosen: "token" | "usdc" | undefined;
  let secret: string | undefined = "secret";
  let now = 0;
  let tick: (() => void) | undefined;
  let observe: (() => void) | undefined;
  const put = (next: PublicSessionView) => {
    session = next;
    observe?.();
  };
  const issue = (kind: number): IssuedSwap => ({
    session,
    approvalId: "approval",
    transaction: Uint8Array.of(kind),
    quote: {
      inAmount: offer.buyback,
      outAmount: offer.about.amount,
      minOut: 1n,
      validUntil: 100n,
      impact: 0,
      feeLamports: 5000,
      validForSecs: 60,
    },
  });
  const sign = async (bytes: Uint8Array) => {
    log.push(`sign ${["combined", "sale", "swap"][bytes[0]]}`);
    return Uint8Array.of(bytes[0] + 10);
  };
  const ports: CheckoutPorts = {
    swapsLive: true,
    wallet: {
      address: initial.wallet,
      sign,
      current: () => true,
      async recover(id) {
        const ask = { wallet: initial.wallet, payload: JSON.stringify({ action: "recover", id }) };
        requests.push(["POST", "/api/checkout/pages", ask]);
        log.push("sign proof");
        requests.push(["POST", "/api/checkout/pages", { ...ask, message: "challenge", signature: "proof" }]);
        return { secret: "new" };
      },
    },
    clock: {
      now: () => now,
      everySecond(fn) {
        tick = fn;
        return () => {
          tick = undefined;
        };
      },
    },
    cache: {
      id: () => id,
      select(next) {
        id = next;
      },
      receipt() {},
      choice: () => chosen,
      previous: () => false,
      facts() {},
      chooseUsdc() {
        chosen = "usdc";
      },
      saveSecret(_, value) {
        secret = value;
      },
      current: () => (id ? session : undefined),
      watch(fn) {
        observe = fn;
        return () => {
          observe = undefined;
        };
      },
      put,
      secret: () => secret,
      forgetSecret() {
        secret = undefined;
      },
      chooseToken() {
        chosen = "token";
      },
      remember() {},
      cancel: async () => {},
      refresh() {
        log.push("refresh");
        get();
      },
      changed() {},
      async read() {
        log.push("read");
        get();
        return session;
      },
    },
    chain: {
      async owner() {
        log.push("owner");
        return initial.wallet;
      },
      async sell(card, amount, report) {
        await ports.wallet?.sign(Uint8Array.of(1));
        await report("signature");
        log.push(`submit ${card} ${amount}`);
      },
    },
    server: {
      async open(body) {
        requests.push([
          "POST",
          "/api/checkout/sessions",
          "page" in body ? body : { ...body, source: "direct" },
        ]);
        return { session, secret: "secret" };
      },
      async keep(id, secret) {
        post(id, "keep", { secret });
        return { ...session, state: "kept" };
      },
      async keepUsdc(id, secret) {
        post(id, "keep-usdc", { secret });
        return { ...session, usdcKept: true };
      },
      async cancelApproval(id, secret, approvalId) {
        post(id, "cancel-approval", { secret, approvalId });
      },
      async sellQuote(id, secret) {
        log.push("sell-quote");
        post(id, "sell-quote", { secret });
        return issue(0);
      },
      async sendSale(id, secret, signed, approvalId) {
        log.push("sell");
        post(id, "sell", { secret, approvalId, signedTransaction: btoa(String.fromCharCode(...signed)) });
        return { ...session, salePending: "signature" };
      },
      async sold(id, signature, secret, sellFor) {
        log.push("sold");
        post(id, "sold", { signature, secret, sellFor });
        return { pending: true, session: { ...session, salePending: signature } };
      },
      async swapQuote(id, secret) {
        log.push("swap-quote");
        post(id, "swap-quote", { secret });
        return issue(2);
      },
      async sendSwap(id, secret, signed, approvalId) {
        log.push("swap");
        post(id, "swap", { secret, approvalId, signedTransaction: btoa(String.fromCharCode(...signed)) });
        return { ...session, swapPending: "swap-signature" };
      },
    },
  };
  return {
    ports,
    log,
    requests,
    put,
    advance(ms: number) {
      now += ms;
      tick?.();
    },
    two() {
      ports.server.sellQuote = async (id, secret) => {
        log.push("sell-quote");
        post(id, "sell-quote", { secret });
        throw new CheckoutRefused("Two approvals", 409, "SALE_SWAP_UNFIT");
      };
    },
  };
}
