"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { CheckoutRefused, type IssuedSwap, tokenCheckoutApi } from "@/lib/checkout/api";
import { checkoutError } from "@/lib/checkout/offer";
import { checkoutSaleAttempts, checkoutSecrets, checkoutSellFor } from "@/lib/checkout/secrets";
import { afterSale, type SellFor, type TokenUnits, tokenSaleOffer } from "@/lib/checkout/sellFor";
import type { CheckoutCard, PublicSessionView } from "@/lib/checkout/session";
import { type JourneyScreen, journeyScreen } from "@/lib/checkout/tokenJourney";
import { NETWORK } from "@/lib/config";
import { buybackRead, cardInfoRead } from "@/lib/data/cards";
import {
  checkoutDepositRead,
  saleRouteRead,
  tokenCheckoutRead,
  tokenCheckoutSettling,
} from "@/lib/data/checkout";
import { SHOWN_FOR, walletChanged } from "@/lib/data/client";
import { signedAction } from "@/lib/data/community";
import { tokenPacksRead } from "@/lib/data/tokenPacks";
import { sellCard } from "@/lib/flow";
import { browserStore, recordSold, soldRecord } from "@/lib/history";
import { walletDeclined } from "@/lib/rpcRetry";
import { swapsOn } from "@/lib/tokenSwap";
import { useWallet } from "../WalletContext";
import { shortSwapNotice } from "./ShortSwapNotice";

export const SWAPS = swapsOn(NETWORK);
const SWAP_DECLINED = "You declined in your wallet. Your USDC is still in it.";
const SALE_DECLINED = "You declined in your wallet. You still hold the Card.";
const USDC_STAYS = "Your USDC is still in your wallet.";
export const SWAP_NOT_LANDED = `The swap did not go through. ${USDC_STAYS} Get a fresh quote to try again.`;
export const QUOTE_EXPIRED = `The quote expired. ${USDC_STAYS} Get a fresh quote to swap.`;
export type Busy = "checking" | "selling" | "keeping" | "keeping-usdc" | "quoting" | "swapping";

export const NO_SECRET = "Connect the original wallet and sign a message to resume here.";

/** The checkout's Card may be kept or sold now: revealed and undecided, or a token checkout's Card she kept. */
function canChoose(
  session: PublicSessionView | undefined,
): session is PublicSessionView & { card: CheckoutCard } {
  return (
    (session?.state === "revealed" || (session?.state === "kept" && session.destination !== null)) &&
    !session.salePending &&
    !!session.card
  );
}

/**
 * One token checkout after its Pack is paid: reads it, and keeps the Card, or sells it through the checkout and
 * swaps the USDC into the token. The Card's screen draws it; the payment side is `useTokenCheckout`'s, on the token
 * page.
 */
export function useCheckoutChoices({
  id,
  expected,
  pollOpened = false,
  readToken = true,
  offersSale = true,
}: {
  id: string | undefined;
  /** The destination this surface was opened for; an opened checkout for another is refused. Undefined: any. */
  expected?: string | null;
  /** Keep reading an opened checkout: its paid Pack may still be opening. */
  pollOpened?: boolean;
  /** Read the checkout's token here; false where the surface already reads it. */
  readToken?: boolean;
  /** The surface draws the Sell row; false where it only waits for the Card, so no swap route is asked. */
  offersSale?: boolean;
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
    if (!connected()) throw new Error("Reconnect the original wallet to continue.");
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
  const [notice, setNotice] = useState<ReactNode>();
  const [quote, setQuote] = useState<IssuedSwap & { expires: number; id: number }>();
  const quotes = useRef(0);
  /** Which Sell she pressed on this visit: only a tap here runs the swap's steps by themselves. */
  const [pressed, setPressed] = useState<SellFor>();
  /** What the gold button showed when she pressed it, and the USDC it was priced for. */
  const shown = useRef<TokenUnits & { usdc: bigint }>(undefined);
  const quoted = useRef(false);
  /** Keep USDC was sent for this tap on Sell for USDC. */
  const keptAsked = useRef(false);
  /** This Card's sale into the token takes two approvals: known once Kasor could not build it as one. */
  const [twoApprovals, setTwoApprovals] = useState(false);
  /** The Card whose one-approval sale was shown to pay short: the next tap takes it. */
  const toldShortSale = useRef<string>(undefined);
  const [approved, setApproved] = useState<number>();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!quote) return;
    const tick = () => {
      const left = Math.ceil((quote.expires - Date.now()) / 1000);
      if (left <= 0) {
        setQuote(undefined);
        setNotice(QUOTE_EXPIRED);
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
  // Only an answer read since this screen opened, never a saved or preloaded copy. It stays drawn while it is asked
  // again (a tab return), and Sell reads ownership again before it signs.
  const [openedAt] = useState(Date.now);
  const owner = ownership.dataUpdatedAt > openedAt ? ownership.data?.owner : undefined;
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
  const priced = deciding ? buyback : undefined;
  const worth = useQuery({
    ...checkoutDepositRead(id ?? "", session?.destination ? priced : undefined),
    enabled: id !== undefined && session?.destination != null && priced !== undefined,
  });
  const worthHere = worth.data?.mint === session?.destination ? worth.data : undefined;
  const destination = session?.destination;
  const tokenQuery = useQuery({
    ...tokenPacksRead(destination ?? ""),
    // Where the surface keeps this read itself, the hook only watches it: a second reader would ask again.
    enabled: destination != null && readToken,
    refetchInterval: false,
  });
  const tokenRead = tokenQuery.data;
  /** The checkout's token, once read for the token it was opened for. */
  const token = destination != null && tokenRead?.token?.mint === destination ? tokenRead.token : undefined;
  const symbol = token?.symbol;
  // The swap is judged here, at the sale's own size: a token Kasor sells no Pack for is never asked.
  const routeAsked =
    offersSale &&
    SWAPS &&
    destination != null &&
    priced !== undefined &&
    token !== undefined &&
    tokenRead?.swapsLive === true &&
    !tokenRead.noSwap;
  const route = useQuery({ ...saleRouteRead(destination ?? undefined, priced), enabled: routeAsked });
  const tokenSale = session
    ? tokenSaleOffer({
        destination: session.destination,
        swapsHere: swapsOn(NETWORK),
        route: token !== undefined && route.data ? BigInt(route.data) : undefined,
        symbol,
        image: token?.image,
        worth: worthHere,
      })
    : undefined;
  const answered = (q: { isFetched: boolean; isError: boolean }) => q.isFetched || q.isError;
  /** Whether `tokenSale` is final: its reads have answered, so its absence means none can be offered. */
  const tokenSaleSettled =
    session !== undefined &&
    (session.destination === null ||
      (answered(tokenQuery) &&
        answered(price) &&
        (priced === undefined || (answered(worth) && (!routeAsked || answered(route))))));
  /** What she chose on this device, kept for the receipt after a reload. */
  const kept = id ? checkoutSellFor.of(id) : undefined;
  const chosen = pressed ?? (kept === "token" || kept === "usdc" ? kept : undefined);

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
    quoted.current = true;
    setBusy("quoting");
    setNotice(undefined);
    try {
      const issued = await tokenCheckoutApi.swapQuote(sessionId, secret);
      // The server deducted quote preparation time and checks expiry again before sending.
      const received = Date.now();
      put(issued.session);
      setSeconds(issued.quote.validForSecs);
      quotes.current += 1;
      setQuote({ ...issued, expires: received + issued.quote.validForSecs * 1000, id: quotes.current });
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
    setPressed(undefined);
    setApproved(undefined);
    quoted.current = false;
    shown.current = undefined;
    keptAsked.current = false;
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
        // A token checkout's kept Card can still be sold through it: this device keeps the secret for that.
        if (s.destination === null) checkoutSecrets.forget(s.id);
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
  const sell = async (wants: SellFor): Promise<boolean> => {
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
    /** The sale and its swap as one approval; "two" when they do not share a transaction. */
    const inOne = async (): Promise<"sent" | "stopped" | "two"> => {
      let issued: Awaited<ReturnType<typeof tokenCheckoutApi.sellQuote>>;
      try {
        issued = await tokenCheckoutApi.sellQuote(sessionId, secret);
      } catch (error) {
        if (error instanceof CheckoutRefused && error.code === "SALE_SWAP_UNFIT") return "two";
        throw error;
      }
      const offered = shown.current;
      const pays = issued.quote.outAmount;
      const wasShown = offered ? (offered.amount * issued.quote.inAmount) / offered.usdc : pays;
      // A sale that pays over 5% under what the button showed waits for her to read it: the next tap takes it.
      if (pays * 100n < wasShown * 95n && toldShortSale.current !== address && offered) {
        toldShortSale.current = address;
        setNotice(
          shortSwapNotice({
            pays,
            shown: wasShown,
            decimals: offered.decimals,
            token: token && { symbol: token.symbol, image: token.image },
          }),
        );
        return "stopped";
      }
      let signed: Uint8Array;
      try {
        signed = await checkedWallet.signTransaction(issued.transaction);
      } catch (error) {
        if (!walletDeclined(error)) throw error;
        setNotice(SALE_DECLINED);
        return "stopped";
      }
      const sent = await tokenCheckoutApi.sendSale(sessionId, secret, signed);
      await data.cancelQueries({ queryKey: tokenCheckoutRead(sessionId).queryKey });
      put(sent);
      if (sent.salePending) checkoutSaleAttempts.keep(sessionId, sent.salePending);
      saved = true;
      return "sent";
    };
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
      if (wants === "token" && swapsOn(NETWORK) && fresh.destination !== null && !twoApprovals) {
        const went = await inOne();
        if (went !== "two") return;
        // Only a sale that takes two approvals says so, from the moment it is known.
        setTwoApprovals(true);
      }
      await sellCard(checkedWallet, address, buyback, async (signature) => {
        // The first read after a restart must find this signature even if the send never answers.
        const answer = await tokenCheckoutApi.sold(sessionId, signature, secret, wants);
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

  /** Sells the Card for USDC, or for the token: the sale, then by themselves the swap's quote and its approval. */
  const sellFor = (wants: SellFor): Promise<boolean> => {
    setPressed(wants);
    if (id) checkoutSellFor.keep(id, wants);
    quoted.current = false;
    keptAsked.current = false;
    setApproved(undefined);
    shown.current =
      wants === "token" && tokenSale && buyback !== undefined
        ? { ...tokenSale.about, usdc: buyback }
        : undefined;
    return sell(wants);
  };

  const moves = {
    keep: () => void keep(),
    sell: () => void sellFor("usdc"),
    sellForToken: () => void sellFor("token"),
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
        setNotice(QUOTE_EXPIRED);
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
          if (error instanceof CheckoutRefused && error.code === "SWAP_EXPIRED") setNotice(QUOTE_EXPIRED);
          else if (error instanceof CheckoutRefused && error.code === "WRONG_SECRET") fail(error);
          else
            setNotice(
              `${error instanceof CheckoutRefused ? checkoutError(error) : (error as Error).message} ${USDC_STAYS}`,
            );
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
    session && wallet && !wrongWallet && !secret && (session.state !== "kept" || session.destination !== null)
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
    swapsLive: swapsOn(NETWORK),
    buyback,
    failed: routeMismatch
      ? "This link does not match your checkout. Continue from Your Cards."
      : !session && read.error
        ? checkoutError(read.error)
        : undefined,
  });

  // A swap Kasor sent that never landed puts the checkout back to offering one: say so.
  const lastKind = useRef(journey.kind);
  useEffect(() => {
    if (lastKind.current === "swapping" && journey.kind === "swap") setNotice(SWAP_NOT_LANDED);
    lastKind.current = journey.kind;
  }, [journey.kind]);

  // One tap on Sell for the token runs on by itself once the sale is final: the quote, then the wallet's approval.
  const step = afterSale({
    intent: pressed,
    journey,
    busy: busy !== undefined,
    quote: quote && { id: quote.id, inAmount: quote.quote.inAmount, outAmount: quote.quote.outAmount },
    quoted: quoted.current,
    approved,
    shown: shown.current,
  });
  const toldShort = useRef<number>(undefined);
  useEffect(() => {
    if (step === "keep-usdc" && !keptAsked.current) {
      keptAsked.current = true;
      moves.keepUsdc();
    } else if (step === "quote") moves.quote();
    else if (step === "approve" && quote) {
      setApproved(quote.id);
      moves.swap();
    } else if (step === "short" && quote && toldShort.current !== quote.id && shown.current) {
      toldShort.current = quote.id;
      setNotice(
        shortSwapNotice({
          pays: quote.quote.outAmount,
          shown: (shown.current.amount * quote.quote.inAmount) / shown.current.usdc,
          decimals: shown.current.decimals,
          token: token && { symbol: token.symbol, image: token.image },
        }),
      );
    }
  });

  return {
    read,
    session,
    journey,
    /** This Card's sale into the token was found to take two approvals: the sale, then the swap. */
    twoApprovals,
    token,
    /** Why a sale is never swapped into the checkout's token, when its mint says so. */
    noSwap: token ? tokenRead?.noSwap : undefined,
    tokenSale,
    tokenSaleSettled,
    /** Which Sell she pressed on this visit; undefined after a reload. */
    pressed,
    /** Which Sell this device chose, also after a reload: the receipt says what she asked for. */
    chosen,
    requireWallet,
    checkedWallet,
    secret,
    deciding,
    saleUnavailable: price.data === null || price.data?.available === false || price.isError,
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
    keep,
    sell: sellFor,
    moves,
  };
}
