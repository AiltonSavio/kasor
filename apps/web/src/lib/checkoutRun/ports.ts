import { hashKey, type QueryClient } from "@tanstack/react-query";
import { tokenCheckoutApi } from "../checkout/api";
import { checkoutSaleAttempts, checkoutSecrets, checkoutSellFor } from "../checkout/secrets";
import type { PublicSessionView } from "../checkout/session";
import { NETWORK } from "../config";
import { cardInfoRead } from "../data/cards";
import { tokenCheckoutRead } from "../data/checkout";
import { walletChanged } from "../data/client";
import { sellCard } from "../flow";
import { swapsOn } from "../tokenSwap";
import type { AppWallet } from "../wallet/types";

type Stop = () => void;
export type CheckoutPorts = {
  swapsLive: boolean;
  server: Pick<typeof tokenCheckoutApi, "sellQuote" | "sendSale" | "sold" | "swapQuote" | "sendSwap">;
  wallet?: { address: string; sign: (bytes: Uint8Array) => Promise<Uint8Array> };
  chain: {
    owner: (card: string, wallet: string) => Promise<string | undefined | null>;
    sell: (card: string, price: bigint, report: (signature: string) => Promise<void>) => Promise<void>;
  };
  cache: {
    current: () => PublicSessionView | undefined;
    watch: (changed: () => void) => Stop;
    read: () => Promise<PublicSessionView>;
    cancel: () => Promise<void>;
    put: (session: PublicSessionView) => void;
    refresh: () => void;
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
  const read = tokenCheckoutRead(id);
  const queryKey = read.queryKey;
  const sessionKey = hashKey(queryKey);
  return {
    swapsLive: swapsOn(NETWORK),
    server: tokenCheckoutApi,
    wallet: wallet && { address: wallet.address, sign: (bytes) => wallet.signTransaction(bytes) },
    chain: {
      owner: async (card, viewer) =>
        (await data.fetchQuery({ ...cardInfoRead(card, viewer), staleTime: 0 })).owner,
      async sell(card, price, report) {
        if (!wallet) throw new Error("Reconnect the original wallet to continue.");
        await sellCard(wallet, card, price, report);
      },
    },
    cache: {
      current: () => data.getQueryData(queryKey),
      watch: (changed) =>
        data.getQueryCache().subscribe((event) => {
          if (
            event.type === "updated" &&
            event.action.type === "success" &&
            event.query.queryHash === sessionKey
          )
            changed();
        }),
      read: () => data.fetchQuery({ ...read, staleTime: 0 }),
      cancel: () => data.cancelQueries({ queryKey }),
      put: (s) => data.setQueryData(queryKey, s),
      refresh: () => void data.invalidateQueries({ queryKey }),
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
  const connected = () => wallet && active && wallet.isCurrent?.() !== false;
  const requireWallet = () => {
    if (!connected()) throw new Error("Reconnect the original wallet to continue.");
  };
  return {
    enter() {
      active = true;
      return () => {
        active = false;
      };
    },
    connected,
    requireWallet,
    checkedWallet: wallet && {
      ...wallet,
      async signTransaction(transaction: Uint8Array) {
        requireWallet();
        const signed = await wallet.signTransaction(transaction);
        requireWallet();
        return signed;
      },
    },
  };
}
