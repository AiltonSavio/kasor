"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { shortAddress } from "@/lib/accountMenu";
import type { BulkBuyback } from "@/lib/cards";
import { CheckoutRefused, type IssuedSwap, reportUntilSeen, tokenCheckoutApi } from "@/lib/checkout/api";
import { checkoutError } from "@/lib/checkout/offer";
import { checkoutSecrets } from "@/lib/checkout/secrets";
import type { PublicSessionView } from "@/lib/checkout/session";
import { type JourneyScreen, journeyScreen } from "@/lib/checkout/tokenJourney";
import { NETWORK, NETWORKS } from "@/lib/config";
import { buybackRead } from "@/lib/data/cards";
import { checkoutDepositRead, tokenCheckoutRead, tokenCheckoutSettling } from "@/lib/data/checkout";
import { SHOWN_FOR, walletChanged } from "@/lib/data/client";
import { usePackList } from "@/lib/data/packs";
import { useTokenPacks } from "@/lib/data/tokenPacks";
import { useUsdcBalance } from "@/lib/data/wallet";
import { PackStillOpening, ripPack, sellCard } from "@/lib/flow";
import { browserStore, recordSold } from "@/lib/history";
import { tokenBuyPath } from "@/lib/routes";
import { walletDeclined } from "@/lib/rpcRetry";
import { swapsOn } from "@/lib/tokenSwap";
import { useRip } from "../RipProvider";
import { SiteHeader } from "../SiteHeader";
import { useTokenPay } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import { type Busy, TokenCheckoutView, type TokenMoves } from "./TokenCheckoutView";

const SWAPS = swapsOn(NETWORK);
const SALE_UNCONFIRMED = "Your sale was sent but is not confirmed yet. It shows here once it is.";
const SWAP_DECLINED = "You declined in your wallet. Your USDC is still in it.";
const NO_SECRET =
  "This checkout was opened on another device. Finish it there, or sell the Card from Your Cards.";
const NOT_OFFERED =
  "This Pack can't be bought for this token right now. Pick another from the token's Packs.";

/** USDC is the checkout with no swap: the server takes it as null. */
const destinationOf = (mint: string) =>
  mint === NETWORKS.mainnet.usdcMint || mint === NETWORKS[NETWORK].usdcMint ? null : mint;

const neverChanges = () => () => {};

/** Runs Ana's own checkout of one Pack for a token: opens it, rips, then keeps, or sells and swaps into her token. */
export function TokenCheckout({ mint, code }: { mint: string; code: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const data = useQueryClient();
  const ripper = useRip();
  const { wallet, openConnect } = useWallet();
  const token = useTokenPacks(mint);
  const packList = usePackList(undefined, { live: true });
  const pack = packList.packs?.find((p) => p.code === code);
  const { balance } = useUsdcBalance(wallet?.address);
  const hydrated = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  const [id, setId] = useState(() => params.get("session") ?? undefined);
  const [busy, setBusy] = useState<Busy>();
  const [notice, setNotice] = useState<string>();
  const [stillOpening, setStillOpening] = useState(false);
  const [quote, setQuote] = useState<IssuedSwap>();

  const read = useQuery({
    ...tokenCheckoutRead(id),
    refetchInterval: (q) =>
      tokenCheckoutSettling(q.state.data) || (stillOpening && q.state.data?.state === "opened")
        ? SHOWN_FOR.checkoutSettling
        : false,
  });
  const session = read.data;
  const secret = id ? checkoutSecrets.of(id) : undefined;
  const card = session?.card;

  const price = useQuery({
    ...buybackRead(card?.address ?? ""),
    enabled: session?.state === "revealed" && card !== undefined,
    refetchInterval: (q) => (q.state.data?.available === false ? SHOWN_FOR.buybackWaiting : false),
  });
  const buyback = price.data?.available ? price.data.price : undefined;
  const worth = useQuery({
    ...checkoutDepositRead(id ?? "", session?.destination ? buyback : undefined),
    enabled: id !== undefined && session?.destination != null && buyback !== undefined,
  });

  const put = (s: PublicSessionView) => data.setQueryData(tokenCheckoutRead(s.id).queryKey, s);
  const fail = (error: unknown) =>
    setNotice(error instanceof CheckoutRefused ? checkoutError(error) : (error as Error).message);

  /** Her checkout, opened the first time she pays: its secret stays on this device. */
  const opened = async (address: string): Promise<PublicSessionView> => {
    if (session) return session;
    const { session: fresh, secret } = await tokenCheckoutApi.open({
      wallet: address,
      destination: destinationOf(mint),
    });
    checkoutSecrets.keep(fresh.id, secret);
    put(fresh);
    setId(fresh.id);
    router.replace(`${tokenBuyPath(mint, code)}?session=${fresh.id}`);
    return fresh;
  };

  const ripNow = async (): Promise<boolean> => {
    if (!wallet) {
      openConnect();
      return false;
    }
    if (!pack) return false;
    setNotice(undefined);
    let s: PublicSessionView;
    try {
      s = await opened(wallet.address);
    } catch (error) {
      fail(error);
      return false;
    }
    if (!s.packs.includes(code)) {
      setNotice(NOT_OFFERED);
      return false;
    }
    const rip = ripper.begin(pack, { walletName: wallet.name, stayOnPage: true });
    return ripPack(wallet, pack, rip.setStage, { onCard: (c) => rip.expect(c), checkout: s.id })
      .then(async (reveal) => {
        const priced: BulkBuyback = {
          available: true,
          price: reveal.buyback,
          expiresAt: reveal.buybackEndsAt,
        };
        data.setQueryData(buybackRead(reveal.card.address).queryKey, priced);
        await data.fetchQuery({ ...tokenCheckoutRead(s.id), staleTime: 0 }).catch(() => undefined);
        rip.deliver(reveal, () => undefined);
        return true;
      })
      .catch((error: unknown) => {
        rip.fail();
        if (error instanceof PackStillOpening) setStillOpening(true);
        else fail(error);
        return false;
      })
      .finally(() => void walletChanged(data, wallet.address));
  };

  const tokenPay = useTokenPay({ purpose: "pack", wallet, swaps: SWAPS, rip: ripNow });

  /** Asks Kasor for a fresh swap of the whole sale: she approves its terms before anything is signed. */
  const quoteSwap = async (sessionId: string, secret: string) => {
    setBusy("quoting");
    setNotice(undefined);
    try {
      const issued = await tokenCheckoutApi.swapQuote(sessionId, secret);
      put(issued.session);
      setQuote(issued);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(undefined);
    }
  };

  const on: TokenMoves = {
    connect: openConnect,
    pay: () => {
      tokenPay.forget();
      void ripNow();
    },
    payWithToken: () => {
      if (!wallet) return openConnect();
      if (pack) tokenPay.show(BigInt(Math.round(pack.price * 1_000_000)));
    },
    keep: () => {
      if (!session || !secret) return;
      setBusy("keeping");
      setNotice(undefined);
      void tokenCheckoutApi
        .keep(session.id, secret)
        .then((s) => {
          put(s);
          checkoutSecrets.forget(s.id);
        })
        .catch(fail)
        .finally(() => setBusy(undefined));
    },
    sell: () => {
      if (!session?.card || !wallet || !secret) return;
      const { id: sessionId, card } = session;
      setBusy("selling");
      setNotice(undefined);
      void sellCard(wallet, card.address, buyback, (signature) => {
        void tokenCheckoutApi.sold(sessionId, signature, secret).catch(() => undefined);
      })
        .then(({ signature }) => {
          recordSold(browserStore(), wallet.address, {
            card: card.address,
            name: card.name,
            imageUrl: card.imageUrl ?? undefined,
            at: Date.now(),
            signature,
          });
          return reportUntilSeen(
            () => tokenCheckoutApi.sold(sessionId, signature, secret),
            SALE_UNCONFIRMED,
            120_000,
          );
        })
        .then((s) => {
          put(s);
          if (s.destination !== null && SWAPS) void quoteSwap(s.id, secret);
        })
        .catch(fail)
        .finally(() => {
          setBusy(undefined);
          void walletChanged(data, wallet.address);
        });
    },
    quote: () => {
      if (session && secret) void quoteSwap(session.id, secret);
    },
    swap: () => {
      if (!session || !secret || !wallet || !quote) return;
      setBusy("swapping");
      setNotice(undefined);
      void wallet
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
          void walletChanged(data, wallet.address);
        });
    },
    again: () => {
      setId(undefined);
      setQuote(undefined);
      setStillOpening(false);
      setNotice(undefined);
      router.push(tokenBuyPath(mint, code));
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

  const wrongWallet = session && wallet && session.wallet !== wallet.address ? session.wallet : undefined;
  // Before she pays there is no session: the pay step is drawn from the Pack alone. Everything here is this device's
  // (its wallet, its saved lists, its secret), so the server's HTML and the first client frame draw the loading step.
  const screen: JourneyScreen = !hydrated
    ? { kind: "loading" }
    : id
      ? journeyScreen({
          session,
          holdsSecret: secret !== undefined,
          swapsLive: SWAPS,
          buyback,
          failed: !session && read.error ? checkoutError(read.error) : undefined,
        })
      : { kind: "pay" };

  return (
    <div className="page">
      <SiteHeader />
      {tokenPay.sheet}
      <TokenCheckoutView
        mint={mint}
        token={token.data?.token}
        pack={pack}
        screen={screen}
        balance={wallet ? balance : undefined}
        walletName={wallet?.name}
        worth={worth.data}
        quote={quote?.quote}
        busy={busy}
        notice={
          wrongWallet
            ? `This checkout is for the wallet ${shortAddress(wrongWallet)}. Connect it to go on.`
            : (notice ??
              (session && !secret && session.state !== "opened" && session.state !== "kept"
                ? NO_SECRET
                : undefined))
        }
        paused={wrongWallet !== undefined}
        stillOpening={stillOpening}
        swapsLive={SWAPS}
        on={on}
      />
    </div>
  );
}
