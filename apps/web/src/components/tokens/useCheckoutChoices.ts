"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { CheckoutRefused, type IssuedSwap, tokenCheckoutApi } from "@/lib/checkout/api";
import { checkoutError } from "@/lib/checkout/offer";
import { checkoutSaleAttempts, checkoutSecrets } from "@/lib/checkout/secrets";
import type { CheckoutCard, PublicSessionView } from "@/lib/checkout/session";
import { type JourneyScreen, journeyScreen } from "@/lib/checkout/tokenJourney";
import { NETWORK } from "@/lib/config";
import { buybackRead, cardInfoRead } from "@/lib/data/cards";
import { checkoutDepositRead, tokenCheckoutRead, tokenCheckoutSettling } from "@/lib/data/checkout";
import { SHOWN_FOR, walletChanged } from "@/lib/data/client";
import { signedAction } from "@/lib/data/community";
import { sellCard } from "@/lib/flow";
import { browserStore, recordSold, soldRecord } from "@/lib/history";
import { walletDeclined } from "@/lib/rpcRetry";
import { swapsOn } from "@/lib/tokenSwap";
import { useWallet } from "../WalletContext";
import type { Busy } from "./TokenCheckoutView";

export const SWAPS = swapsOn(NETWORK);
const SWAP_DECLINED = "You declined in your wallet. Your USDC is still in it.";
export const NO_SECRET = "Connect the original wallet and sign a message to resume here.";

export function canChoose(
  session: PublicSessionView | undefined,
): session is PublicSessionView & { card: CheckoutCard } {
  return session?.state === "revealed" && !session.salePending && !!session.card;
}

/**
 * One token checkout after its Pack is paid: reads it, and keeps the Card, or sells it through the checkout and
 * swaps the USDC into the token. The checkout page and the Card's screen both draw it; the payment side is
 * `useTokenCheckout`'s.
 */
export function useCheckoutChoices({
  id,
  expected,
  pollOpened = false,
}: {
  id: string | undefined;
  /** The destination this surface was opened for; an opened checkout for another is refused. Undefined: any. */
  expected?: string | null;
  /** Keep reading an opened checkout: its paid Pack may still be opening. */
  pollOpened?: boolean;
}) {
  const data = useQueryClient();
  const { wallet } = useWallet();
  const current = useRef(wallet);
  useLayoutEffect(() => {
    current.current = wallet;
    return () => {
      current.current = undefined;
    };
  }, [wallet]);
  const connected = () => wallet && current.current === wallet && wallet.isCurrent?.() !== false;
  const requireWallet = () => {
    if (!connected()) throw new Error(`Reconnect the original wallet on Solana ${NETWORK} to continue.`);
  };
  const checkedWallet = wallet && {
    ...wallet,
    async signTransaction(transaction: Uint8Array) {
      requireWallet();
      const signed = await wallet.signTransaction(transaction);
      requireWallet();
      return signed;
    },
  };
  const [restored, setRestored] = useState<string>();
  const [busy, setBusy] = useState<Busy>();
  const [notice, setNotice] = useState<string>();
  const [quote, setQuote] = useState<IssuedSwap & { expires: number }>();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!quote) return;
    const tick = () => {
      const left = Math.ceil((quote.expires - Date.now()) / 1000);
      if (left <= 0) {
        setQuote(undefined);
        setNotice("Quote expired. Get a fresh quote before approving.");
      } else setSeconds(left);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [quote]);

  const read = useQuery({
    ...tokenCheckoutRead(id),
    refetchInterval: (q) =>
      tokenCheckoutSettling(q.state.data) || (pollOpened && q.state.data?.state === "opened")
        ? SHOWN_FOR.checkoutSettling
        : false,
  });
  const session = read.data;
  const routeMismatch =
    session &&
    (session.kind !== "public" ||
      (expected !== undefined &&
        session.state === "opened" &&
        !session.confirming &&
        session.destination !== expected));
  const secret = id ? (restored ?? checkoutSecrets.of(id)) : undefined;
  const card = session?.card;

  const deciding = canChoose(session);
  const ownership = useQuery({
    ...cardInfoRead(card?.address ?? "", session?.wallet),
    enabled: deciding && !!secret,
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.owner && !q.state.error ? false : SHOWN_FOR.checkoutSettling),
  });
  const owner = ownership.isFetching || ownership.isError ? undefined : ownership.data?.owner;
  const held = deciding && owner === session.wallet;
  const previous = id && checkoutSaleAttempts.of(id);
  const saleNotice =
    deciding && secret
      ? !owner
        ? "Checking Card ownership…"
        : !held
          ? "This Card is no longer in this wallet. Check its latest transfer before continuing."
          : previous
            ? "Sale failed. The Card is still in your wallet."
            : undefined
      : undefined;

  useEffect(() => {
    if (session?.salePending) {
      checkoutSaleAttempts.keep(session.id, session.salePending);
      setNotice(undefined);
    }
    if (session?.state === "sold" || session?.state === "kept") checkoutSaleAttempts.forget(session.id);
  }, [session]);

  // Only the server's finalized receipt belongs in Your Cards, including after a reload.
  useEffect(() => {
    if (!session?.sale || !card || session.wallet !== wallet?.address) return;
    const store = browserStore();
    const prior = soldRecord(store, session.wallet, card.address);
    if (prior?.signature === session.sale.signature && prior.refund === session.sale.amount) return;
    recordSold(store, session.wallet, {
      card: card.address,
      name: card.name,
      imageUrl: card.imageUrl ?? undefined,
      at: prior?.signature === session.sale.signature ? prior.at : Date.now(),
      signature: session.sale.signature,
      refund: session.sale.amount,
    });
    void walletChanged(data, session.wallet);
  }, [session, card, wallet?.address, data]);

  const price = useQuery({
    ...buybackRead(card?.address ?? ""),
    enabled: !!card && (deciding || session?.state === "kept"),
    refetchInterval: (q) =>
      q.state.data === null || q.state.error || q.state.data?.available === false
        ? SHOWN_FOR.buybackWaiting
        : false,
  });
  const buyback = !price.isError && price.data?.available ? price.data.price : undefined;
  const worth = useQuery({
    ...checkoutDepositRead(id ?? "", session?.destination ? buyback : undefined),
    enabled: deciding && id !== undefined && session?.destination != null && buyback !== undefined,
  });

  const put = (s: PublicSessionView) => data.setQueryData(tokenCheckoutRead(s.id).queryKey, s);
  const fail = (error: unknown) => {
    if (id && error instanceof CheckoutRefused && error.code === "WRONG_SECRET") {
      checkoutSecrets.forget(id);
      setRestored(undefined);
      setQuote(undefined);
      setNotice("This checkout was resumed elsewhere. Sign again to continue here.");
      return;
    }
    setNotice(error instanceof CheckoutRefused ? checkoutError(error) : (error as Error).message);
  };

  /** Asks Kasor for a fresh swap of the whole sale: she approves its terms before anything is signed. */
  const quoteSwap = async (sessionId: string, secret: string) => {
    setBusy("quoting");
    setNotice(undefined);
    try {
      const issued = await tokenCheckoutApi.swapQuote(sessionId, secret);
      // The server deducted quote preparation time and checks expiry again before sending.
      const received = Date.now();
      put(issued.session);
      setSeconds(issued.quote.validForSecs);
      setQuote({ ...issued, expires: received + issued.quote.validForSecs * 1000 });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(undefined);
    }
  };

  /** Forgets what this surface held of its checkout, so the next one starts clean. */
  const forget = () => {
    setRestored(undefined);
    setQuote(undefined);
    setNotice(undefined);
  };

  /** Resolves true once the checkout has recorded the Card as kept. */
  const keep = async (): Promise<boolean> => {
    if (!session || !secret || !connected() || session.wallet !== wallet?.address || busy || routeMismatch)
      return false;
    setBusy("keeping");
    setNotice(undefined);
    return tokenCheckoutApi
      .keep(session.id, secret)
      .then((s) => {
        put(s);
        checkoutSecrets.forget(s.id);
        void walletChanged(data, s.wallet);
        return s.state === "kept";
      })
      .catch((error: unknown) => {
        fail(error);
        return false;
      })
      .finally(() => setBusy(undefined));
  };

  /** Resolves true once the sale is registered with the checkout (its signature), false if it never was. */
  const sell = async (): Promise<boolean> => {
    if (
      !held ||
      !checkedWallet ||
      !secret ||
      session.wallet !== checkedWallet.address ||
      buyback === undefined ||
      busy ||
      routeMismatch
    )
      return false;
    const sessionId = session.id;
    setBusy("selling");
    setNotice(undefined);
    let saved = false;
    const address = session.card.address;
    const submit = async () => {
      const [fresh, info] = await Promise.all([
        data.fetchQuery({ ...tokenCheckoutRead(sessionId), staleTime: 0 }),
        data.fetchQuery({ ...cardInfoRead(address, checkedWallet.address), staleTime: 0 }),
      ]);
      if (
        !canChoose(fresh) ||
        fresh.wallet !== checkedWallet.address ||
        fresh.card.address !== address ||
        info.owner !== checkedWallet.address
      )
        return;
      await sellCard(checkedWallet, address, buyback, async (signature) => {
        // The first read after a restart must find this signature even if the send never answers.
        const answer = await tokenCheckoutApi.sold(sessionId, signature, secret);
        await data.cancelQueries({ queryKey: tokenCheckoutRead(sessionId).queryKey });
        put(answer.session);
        if (answer.session.salePending !== signature)
          throw new Error("The sale was not submitted. Check your checkout before trying again.");
        checkoutSaleAttempts.keep(sessionId, signature);
        saved = true;
      });
    };
    await submit()
      .catch((error: unknown) => {
        // Once registered, the session's finalized read decides even if the send reported failure.
        if (!saved) fail(error);
      })
      .finally(() => {
        setBusy(undefined);
        void data.invalidateQueries({ queryKey: tokenCheckoutRead(sessionId).queryKey });
        void walletChanged(data, checkedWallet.address);
      });
    return saved;
  };

  const moves = {
    keep: () => void keep(),
    sell: () => void sell(),
    quote: () => {
      if (session && secret) void quoteSwap(session.id, secret);
    },
    swap: () => {
      if (
        !session ||
        !secret ||
        !checkedWallet ||
        !quote ||
        !connected() ||
        session.wallet !== checkedWallet.address ||
        busy
      )
        return;
      if (quote.expires <= Date.now()) {
        setQuote(undefined);
        void quoteSwap(session.id, secret);
        return;
      }
      setBusy("swapping");
      setNotice(undefined);
      void checkedWallet
        .signTransaction(quote.transaction)
        .then((signed) => tokenCheckoutApi.sendSwap(session.id, secret, signed))
        .then((s) => {
          put(s);
          setQuote(undefined);
        })
        .catch((error: unknown) => {
          if (walletDeclined(error)) return setNotice(SWAP_DECLINED);
          setQuote(undefined);
          // Kasor alone sends a swap, so a quote that expired before it reached Kasor is simply asked again.
          if (error instanceof CheckoutRefused && error.code === "SWAP_EXPIRED")
            return void quoteSwap(session.id, secret);
          fail(error);
          void data.invalidateQueries({ queryKey: tokenCheckoutRead(session.id).queryKey });
        })
        .finally(() => {
          setBusy(undefined);
          void walletChanged(data, checkedWallet.address);
        });
    },
    keepUsdc: () => {
      if (!session || !secret) return;
      setBusy("keeping-usdc");
      setNotice(undefined);
      setQuote(undefined);
      void tokenCheckoutApi
        .keepUsdc(session.id, secret)
        .then(put)
        .catch(fail)
        .finally(() => setBusy(undefined));
    },
  };

  const wrongWallet =
    session && (session.wallet !== wallet?.address || wallet?.isCurrent?.() === false)
      ? session.wallet
      : undefined;

  /** The connected wallet may resume this checkout here after signing a message with it. */
  const recover =
    session && wallet && !wrongWallet && !secret && session.state !== "kept"
      ? () =>
          void signedAction<{ secret: string }>(wallet, { action: "recover", id: session.id })
            .then((result) => {
              checkoutSecrets.keep(session.id, result.secret);
              setRestored(result.secret);
              setNotice(undefined);
            })
            .catch(fail)
      : undefined;

  const journey: JourneyScreen = journeyScreen({
    session,
    holdsSecret: secret !== undefined,
    cardHeld: held,
    swapsLive: SWAPS,
    buyback,
    failed: routeMismatch
      ? "This link does not match your checkout. Continue from Your Cards."
      : !session && read.error
        ? checkoutError(read.error)
        : undefined,
  });

  return {
    read,
    session,
    journey,
    connected,
    requireWallet,
    checkedWallet,
    secret,
    deciding,
    held,
    buyback,
    saleUnavailable: price.data === null || price.data?.available === false || price.isError,
    worth: worth.data?.mint === session?.destination ? worth.data : undefined,
    quote: quote ? { ...quote.quote, validForSecs: seconds } : undefined,
    busy,
    setBusy,
    notice,
    setNotice,
    saleNotice,
    wrongWallet,
    wrongWalletNotice: wrongWallet
      ? `This checkout is for the wallet ${shortAddress(wrongWallet)}. Connect it to go on.`
      : undefined,
    routeMismatch,
    put,
    fail,
    forget,
    recover,
    /** Keep, sell and swap as promises, for a surface that chains them. */
    keep,
    sell,
    moves,
  };
}
