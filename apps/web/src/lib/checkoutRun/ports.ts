import { hashKey, type QueryClient } from "@tanstack/react-query";
import { tokenCheckoutApi } from "../checkout/api";
import { checkoutSaleAttempts, checkoutSecrets, checkoutSellFor } from "../checkout/secrets";
import type { PublicSessionView } from "../checkout/session";
import { NETWORK } from "../config";
import { cardInfoRead } from "../data/cards";
import { checkoutInputRead, readSessionNow, tokenCheckoutRead } from "../data/checkout";
import { walletChanged } from "../data/client";
import { signedAction } from "../data/community";
import { sellCard } from "../flow";
import { browserStore, recordSaleFacts, recordSold, soldRecord } from "../history";
import { swapsOn } from "../tokenSwap";
import type { AppWallet } from "../wallet/types";
import { answering } from "../wallet/wait";

type Stop = () => void;
export type CheckoutPorts = {
  swapsLive: boolean;
  server: Pick<
    typeof tokenCheckoutApi,
    | "open"
    | "keep"
    | "keepUsdc"
    | "cancelApproval"
    | "sellQuote"
    | "sendSale"
    | "sold"
    | "swapQuote"
    | "sendSwap"
  >;
  wallet?: {
    recover: (id: string) => Promise<{ secret: string }>;
    current: () => boolean;
    address: string;
    sign: (bytes: Uint8Array) => Promise<Uint8Array>;
  };
  chain: {
    owner: (card: string, wallet: string) => Promise<string | undefined | null>;
    sell: (card: string, price: bigint, report: (signature: string) => Promise<void>) => Promise<void>;
  };
  cache: {
    id: () => string | undefined;
    select: (next: string | undefined) => void;
    saveSecret: (id: string, secret: string) => void;
    receipt: (s: PublicSessionView, viewer?: string) => void;
    choice: () => "token" | "usdc" | undefined;
    previous: () => boolean;
    facts: (session: PublicSessionView, card: string, sale: import("../checkout/soldSale").SoldSale) => void;
    chooseUsdc: () => void;
    current: () => PublicSessionView | undefined;
    watch: (changed: () => void) => Stop;
    read: () => Promise<PublicSessionView>;
    cancel: () => Promise<void>;
    put: (session: PublicSessionView) => void;
    refresh: () => void | Promise<void>;
    changed: (wallet: string) => void;
    secret: () => string | undefined;
    forgetSecret: () => void;
    chooseToken: () => void;
    remember: (signature: string) => void;
  };
  clock: { now: () => number; everySecond: (tick: () => void) => Stop };
};

export function browserPorts(
  data: QueryClient,
  id: string | undefined,
  wallet: AppWallet | undefined,
): CheckoutPorts {
  const key = () => tokenCheckoutRead(id).queryKey;
  const read = () => readSessionNow(data, tokenCheckoutRead(id));
  return {
    swapsLive: swapsOn(NETWORK),
    server: tokenCheckoutApi,
    wallet: wallet && {
      recover: (id) => signedAction<{ secret: string }>(wallet, { action: "recover", id }),
      current: () => wallet.isCurrent?.() !== false,
      address: wallet.address,
      sign: (bytes) => wallet.signTransaction(bytes),
    },
    chain: {
      owner: async (card, viewer) =>
        (await data.fetchQuery({ ...cardInfoRead(card, viewer), staleTime: 0 })).owner,
      async sell(card, price, report) {
        if (!wallet) throw new Error("Reconnect the original wallet to continue.");
        await sellCard(wallet, card, price, report);
      },
    },
    cache: {
      id: () => id,
      select(next) {
        id = next;
      },
      saveSecret: checkoutSecrets.keep,
      previous: () => !!id && !!checkoutSaleAttempts.of(id),
      choice() {
        const value = id && checkoutSellFor.of(id);
        return value === "token" || value === "usdc" ? value : undefined;
      },
      facts: (session, card, sale) => recordSaleFacts(browserStore(), session.wallet, card, sale),
      chooseUsdc() {
        if (id) checkoutSellFor.keep(id, "usdc");
      },
      receipt(session, viewer = wallet?.address) {
        const { card, sale } = session;
        if (session.salePending) checkoutSaleAttempts.keep(session.id, session.salePending);
        if (session.state === "sold" || session.state === "kept") checkoutSaleAttempts.forget(session.id);
        if (!sale || !card || session.wallet !== viewer) return;
        const store = browserStore();
        const prior = soldRecord(store, session.wallet, card.address);
        if (prior?.signature === sale.signature && prior.refund === sale.amount) return;
        recordSold(store, session.wallet, {
          card: card.address,
          name: card.name,
          imageUrl: card.imageUrl ?? undefined,
          at: prior?.signature === sale.signature ? prior.at : Date.now(),
          signature: sale.signature,
          refund: sale.amount,
        });
        void walletChanged(data, session.wallet);
      },
      current: () => data.getQueryData(key()),
      watch: (changed) =>
        data.getQueryCache().subscribe((event) => {
          if (
            event.type === "updated" &&
            event.action.type === "success" &&
            event.query.queryHash === hashKey(key())
          )
            changed();
        }),
      read,
      cancel: () => data.cancelQueries({ queryKey: key() }),
      put: (s) => data.setQueryData(tokenCheckoutRead(s.id).queryKey, s),
      async refresh() {
        if (!id) return;
        void data.invalidateQueries({ queryKey: checkoutInputRead(id).queryKey });
        // The poll keeps the cached session and follows an uncertain payment or sale.
        await read().catch(() => undefined);
      },
      changed: (address) => void walletChanged(data, address),
      secret: () => (id ? checkoutSecrets.of(id) : undefined),
      forgetSecret: () => {
        if (id) checkoutSecrets.forget(id);
      },
      chooseToken: () => {
        if (id) checkoutSellFor.keep(id, "token");
      },
      remember: (signature) => {
        if (id) checkoutSaleAttempts.keep(id, signature);
      },
    },
    clock: {
      now: () => Date.now(),
      everySecond(tick) {
        const timer = setInterval(tick, 1000);
        return () => clearInterval(timer);
      },
    },
  };
}

/** A wallet answer only belongs to the visit and account that asked for it. */
export function walletVisit(wallet: AppWallet | undefined) {
  let active = false;
  let controller = new AbortController();
  const connected = () => wallet && active && wallet.isCurrent?.() !== false;
  const requireWallet = () => {
    if (!connected()) throw new Error("Reconnect the original wallet to continue.");
  };
  return {
    enter() {
      active = true;
      controller = new AbortController();
      return () => {
        active = false;
        controller.abort();
      };
    },
    connected,
    requireWallet,
    checkedWallet: wallet && {
      ...wallet,
      isCurrent: () => !!connected(),
      signMessage:
        wallet.signMessage &&
        (async (message: Uint8Array) => {
          requireWallet();
          if (!wallet.signMessage) throw new Error("Connect a wallet that can sign messages.");
          const signed = await answering(wallet, controller.signal).signMessage?.(message);
          if (!signed) throw new Error("Connect a wallet that can sign messages.");
          requireWallet();
          return signed;
        }),
      async signTransaction(transaction: Uint8Array) {
        requireWallet();
        // An approval always ends, so no step of the checkout waits on a wallet for good.
        const signed = await answering(wallet, controller.signal).signTransaction(transaction);
        requireWallet();
        return signed;
      },
    },
  };
}
