"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import type { BulkBuyback } from "@/lib/cards";
import { sendAndConfirm } from "@/lib/chain";
import { CheckoutRefused, checkoutApi, reportSale, reportSwap } from "@/lib/checkout/api";
import { cardFacts, checkoutScene } from "@/lib/checkout/look";
import { checkoutError, offeredPacks, packListShown } from "@/lib/checkout/offer";
import type { CheckoutCard, WindowSession } from "@/lib/checkout/session";
import { depositOf } from "@/lib/checkout/swapMode";
import { announceOpened, outcomeOf, tellApp, type WindowContext } from "@/lib/checkout/tellApp";
import { NETWORK } from "@/lib/config";
import { buybackRead, cardDataRead } from "@/lib/data/cards";
import {
  checkoutDepositRead,
  checkoutSessionRead,
  checkoutWaitingRead,
  sessionSettling,
} from "@/lib/data/checkout";
import { SHOWN_FOR, walletChanged } from "@/lib/data/client";
import { usePackList } from "@/lib/data/packs";
import { useUsdcBalance } from "@/lib/data/wallet";
import { PackStillOpening, ripPack, sellCard } from "@/lib/flow";
import { CHECKOUT } from "@/lib/routes";
import { sendSwap } from "@/lib/tokenPay";
import { quoteBuy, SwapRefused, swapsOn, swapTransaction } from "@/lib/tokenSwap";
import { useRip } from "../RipProvider";
import { useTokenPay } from "../TokenPaySheet";
import { useWallet } from "../WalletContext";
import { type CheckoutMoves, type CheckoutScreen, CheckoutView, type SwapShown } from "./CheckoutView";

const NO_SESSION = "This checkout link names no session. Open it again from the app.";
const SWAPS = swapsOn(NETWORK);
const swappingInto = (symbol = "the deposit token") => `Swapping into ${symbol}. This takes a few seconds.`;
const SWAP_DECLINED = "You declined in your wallet. Your USDC is still in it.";
const SWAP_NOT_DONE = "The swap did not go through. Your USDC is still in your wallet.";
const SWAP_UNSURE = "We could not confirm the swap yet. Check your wallet before swapping again.";
/** How long an App's short review of the Card stands before its screen with Sell. */
export const REVIEW_MS = 2400;

/** Runs one checkout window: reads its session, rips with the site's own rip, sells or keeps, tells the app. */
export function CheckoutWindow() {
  const params = useSearchParams();
  const router = useRouter();
  const data = useQueryClient();
  const ripper = useRip();
  const { wallet, openConnect, starterOnItsWay } = useWallet();
  const packList = usePackList(undefined, { live: true });
  const listed = packListShown(packList.packs, packList.failed);
  const onSale = listed.kind === "read" ? listed.packs : undefined;
  const { balance } = useUsdcBalance(wallet?.address);
  const ctx = useMemo<WindowContext>(
    () => ({
      mode: params.get("mode") === "redirect" ? "redirect" : "popup",
      nonce: params.get("nonce") ?? "",
    }),
    [params],
  );
  const [id, setId] = useState(() => params.get("session") ?? undefined);
  const [notice, setNotice] = useState<string>();
  const [stillOpening, setStillOpening] = useState(false);
  const [busy, setBusy] = useState<"selling" | "keeping">();
  const [saleError, setSaleError] = useState<string>();
  const [skipped, setSkipped] = useState(false);
  const [swap, setSwap] = useState<SwapShown>();
  /** The Card a review is showing, until it gives way to the Card's screen. */
  const [reviewing, setReviewing] = useState<string>();
  const announced = useRef<string>(undefined);
  const swapFor = useRef<string>(undefined);

  const read = useQuery({
    ...checkoutSessionRead(id),
    refetchInterval: (query) =>
      sessionSettling(query.state.data, stillOpening) ? SHOWN_FOR.checkoutSettling : false,
  });
  const session = read.data;
  const completed = session && depositOf(session);
  const handedBack = useRef<string>(undefined);
  const finished =
    session?.state === "sold" &&
    !!session.sale &&
    !session.rehearsalPending &&
    (!!completed || !session.app.depositToken || !SWAPS);
  useEffect(() => {
    if (!finished || !session || handedBack.current === session.id) return;
    handedBack.current = session.id;
    tellApp(ctx, outcomeOf(session), session.returnUrl);
  }, [finished, session, ctx]);
  const look = session ? checkoutScene(session.look, session.app) : undefined;

  const failed = !id ? NO_SESSION : !session && read.error ? checkoutError(read.error) : undefined;
  const state = session?.state;
  const card = session?.card;

  const put = (s: WindowSession) => data.setQueryData(checkoutSessionRead(s.id).queryKey, s);
  /** Makes another session this window's: its address names it from now on. */
  const switchTo = useCallback(
    (next: string) => {
      setId(next);
      router.replace(
        `${CHECKOUT}?${new URLSearchParams({ session: next, mode: ctx.mode, nonce: ctx.nonce })}`,
      );
    },
    [ctx, router],
  );

  useEffect(() => {
    if (!session || announced.current === session.id) return;
    announced.current = session.id;
    announceOpened(ctx, session.id, session.returnUrl);
  }, [ctx, session]);

  const continuedIn = state === "abandoned" ? session?.continuedIn : undefined;
  useEffect(() => {
    if (continuedIn) switchTo(continuedIn);
  }, [continuedIn, switchTo]);

  const price = useQuery({
    ...buybackRead(card?.address ?? ""),
    enabled: state === "revealed" && card !== undefined,
    refetchInterval: (query) => (query.state.data?.available === false ? SHOWN_FOR.buybackWaiting : false),
  });
  const buyback = price.data?.available ? price.data.price : undefined;
  // With no rip to show them, the Card's screen lists its year and grade.
  const record = useQuery({
    ...cardDataRead(card?.address ?? ""),
    enabled: look?.facts === true && state === "revealed" && card !== undefined,
  });
  const facts = look?.facts ? cardFacts(record) : undefined;
  // The review is about the grade: its time starts once the facts are read, or known not to be.
  const factsSettled = facts !== undefined && facts !== "reading";
  useEffect(() => {
    if (!reviewing || !factsSettled) return;
    const timer = setTimeout(() => setReviewing(undefined), REVIEW_MS);
    return () => clearTimeout(timer);
  }, [reviewing, factsSettled]);

  // A returning Player is offered the pack an earlier checkout of this app sold them, before a new one.
  const waiting = useQuery({
    ...checkoutWaitingRead(id ?? "", wallet?.address ?? ""),
    enabled: state === "opened" && id !== undefined && wallet !== undefined,
  });
  const offer = waiting.data?.[0];

  const offered = useMemo(() => offeredPacks(session?.packs ?? [], onSale ?? []), [session?.packs, onSale]);

  // The sale in the app's deposit token: its Buyback Price before the sale, what it sold for after.
  const depositMint = session?.app.depositToken;
  const depositFor =
    state === "revealed"
      ? buyback
      : state === "sold" && session?.sale
        ? BigInt(session.sale.amount)
        : undefined;
  const deposit = useQuery({
    ...checkoutDepositRead(id ?? "", depositMint ? depositFor : undefined),
    enabled: depositMint !== undefined && depositFor !== undefined && id !== undefined,
  });
  const depositShown =
    !depositMint || depositFor === undefined
      ? undefined
      : (deposit.data ?? (deposit.isError ? undefined : "reading"));

  /** Rips one of the app's packs; answers whether it was bought, as the token sheet asks after its swap. */
  const ripNow = async (code: string): Promise<boolean> => {
    const pack = onSale?.find((p) => p.code === code);
    if (!session || !look || !pack) return false;
    if (!wallet) {
      openConnect();
      return false;
    }
    setNotice(undefined);
    const rip = ripper.begin(pack, {
      walletName: wallet.name,
      stayOnPage: true,
      scene: look.scene,
      ribbon: look.ribbon,
      back: look.back,
      sealImage: look.seal?.image,
      sealName: look.seal?.name,
    });
    return ripPack(wallet, pack, rip.setStage, {
      onCard: (c) => rip.expect(c),
      checkout: { id: session.id, kind: "app" },
    })
      .then(async (reveal) => {
        const priced: BulkBuyback = {
          available: true,
          price: reveal.buyback,
          expiresAt: reveal.buybackEndsAt,
        };
        data.setQueryData(buybackRead(reveal.card.address).queryKey, priced);
        const landed: CheckoutCard = {
          address: reveal.card.address,
          name: reveal.card.name,
          imageUrl: reveal.card.imageUrl ?? null,
        };
        const fresh = await data
          .fetchQuery({ ...checkoutSessionRead(session.id), staleTime: 0 })
          .catch(() => undefined);
        put(
          fresh?.state === "revealed"
            ? fresh
            : { ...session, state: "revealed", card: landed, wallet: wallet.address },
        );
        if (look.review) setReviewing(reveal.card.address);
        rip.deliver(reveal, () => undefined);
        return true;
      })
      .catch((error: unknown) => {
        rip.fail();
        if (error instanceof PackStillOpening) setStillOpening(true);
        else setNotice(checkoutError(error));
        return false;
      })
      .finally(() => void walletChanged(data, wallet.address));
  };

  const tokenPay = useTokenPay({
    purpose: "pack",
    wallet,
    swaps: SWAPS,
    rip: async () => (swapFor.current ? ripNow(swapFor.current) : false),
  });

  const swapIntoDeposit = async (sold = session) => {
    if (!SWAPS || !sold?.sale || !wallet || !depositMint) return;
    const sale = BigInt(sold.sale.amount);
    try {
      setSwap({ busy: "Checking the token's market." });
      // The swap decides from a fresh verdict, never from the copy on screen.
      const quoted = await data.fetchQuery({ ...checkoutDepositRead(sold.id, sale), staleTime: 0 });
      if (quoted.verdict === "cant-pay") return setSwap({ error: quoted.reason });
      setSwap({ busy: "Getting a quote for the swap." });
      const quote = await quoteBuy({ outputMint: quoted.mint, usdc: sale });
      setSwap({ busy: "Preparing the swap." });
      const built = await swapTransaction(quote, wallet.address);
      const outcome = await sendSwap(built, {
        sign: (tx) => wallet.signTransaction(tx),
        send: sendAndConfirm,
        onStep: (step) =>
          setSwap({
            busy: step === "approving" ? "Approve the swap in your wallet." : swappingInto(quoted.symbol),
          }),
      });
      if (outcome.kind === "declined") return setSwap({ error: SWAP_DECLINED });
      if (outcome.kind === "failed") return setSwap({ error: SWAP_NOT_DONE });
      if (outcome.kind === "unknown") return setSwap({ error: SWAP_UNSURE });
      setSwap({ busy: "Checking the swap on chain." });
      put(await reportSwap(sold.id, outcome.signature));
      setSwap(undefined);
    } catch (error) {
      setSwap({
        error:
          error instanceof SwapRefused
            ? error.message
            : error instanceof CheckoutRefused
              ? checkoutError(error)
              : SWAP_UNSURE,
      });
    } finally {
      void walletChanged(data, wallet.address);
    }
  };

  const on: CheckoutMoves = {
    back: () => tellApp(ctx, outcomeOf(session, failed), session?.returnUrl),
    connect: openConnect,
    pay: (code) => {
      tokenPay.forget();
      void ripNow(code);
    },
    payWithToken: (code) => {
      const offer = offered.find((o) => o.pack.code === code);
      if (!offer) return;
      if (!wallet) return openConnect();
      swapFor.current = code;
      tokenPay.show(offer.cost);
    },
    swap: () => void swapIntoDeposit(),
    sell: () => {
      if (!session?.card || !wallet || session.salePending || busy) return;
      if (session.wallet && session.wallet !== wallet.address) {
        setSaleError(
          `This Card is in the wallet ${shortAddress(session.wallet)}. Connect that wallet to sell it.`,
        );
        return;
      }
      const sessionId = session.id;
      setBusy("selling");
      setSaleError(undefined);
      void sellCard(wallet, session.card.address, buyback, async (signature) => {
        const answer = await checkoutApi.sold(sessionId, signature);
        await data.cancelQueries({ queryKey: checkoutSessionRead(sessionId).queryKey });
        put(answer.session);
        if (answer.session.salePending !== signature)
          throw new Error("The sale was not submitted. Check your checkout before trying again.");
      })
        .then(({ signature }) => reportSale(sessionId, signature))
        .then(async (sold) => {
          put(sold);
          if (SWAPS && sold.app.depositToken && !depositOf(sold)) await swapIntoDeposit(sold);
        })
        .catch((error: unknown) => setSaleError(checkoutError(error)))
        .finally(() => {
          setBusy(undefined);
          void walletChanged(data, wallet.address);
        });
    },
    keep: () => {
      if (!session) return;
      setBusy("keeping");
      setSaleError(undefined);
      void checkoutApi
        .keep(session.id)
        .then(put)
        .catch((error: unknown) => setSaleError(checkoutError(error)))
        .finally(() => setBusy(undefined));
    },
    continueWaiting: () => {
      if (!session || !offer) return;
      void checkoutApi
        .continueInto(session.id, offer.id)
        .then(put)
        .then(() => switchTo(offer.id))
        .catch((error: unknown) => setNotice(checkoutError(error)));
    },
    skipWaiting: () => setSkipped(true),
    skipReview: () => setReviewing(undefined),
    done: () => tellApp(ctx, outcomeOf(session), session?.returnUrl),
  };

  const screen = ((): CheckoutScreen => {
    if (failed) return { kind: "failed", message: failed };
    if (!session) return { kind: "loading" };
    switch (session.state) {
      case "sold":
        return card && session.sale
          ? {
              kind: "sold",
              card,
              amount: BigInt(session.sale.amount),
              deposit: finished && !completed ? undefined : depositShown,
              swap: session.rehearsalPending
                ? { busy: swappingInto(deposit.data?.symbol) }
                : completed
                  ? { done: { amount: BigInt(completed.amount), decimals: completed.decimals } }
                  : swap,
            }
          : { kind: "loading" };
      case "kept":
        return card ? { kind: "kept", card } : { kind: "loading" };
      case "abandoned":
        return session.continuedIn
          ? { kind: "loading" }
          : { kind: "failed", message: `This checkout timed out. Open it again from ${session.app.name}.` };
      case "revealed":
        if (session.salePending) return { kind: "opening", message: "Checking the sale of your Card…" };
        if (card && reviewing === card.address)
          return {
            kind: "review",
            card,
            facts: facts === "reading" ? "reading" : Array.isArray(facts) ? facts : [],
          };
        return card
          ? {
              kind: "reveal",
              card,
              buyback,
              alwaysSell: session.alwaysSell,
              busy,
              error: saleError ?? (price.error ? checkoutError(price.error) : undefined),
              deposit: depositShown,
              ...(facts ? { facts } : {}),
            }
          : { kind: "loading" };
      case "paid":
        return {
          kind: "opening",
          message: "Your pack is paid for and opening. Your Card shows here in a moment.",
        };
      case "opened":
        if (offer && !skipped) return { kind: "waiting", card: offer.card };
        if (stillOpening)
          return {
            kind: "opening",
            message: "Your pack is still opening. Your Card shows here once it lands.",
          };
        if (listed.kind === "reading") return { kind: "loading" };
        return {
          kind: "packs",
          packs: offered,
          wallet: wallet ? { name: wallet.name, balance, adding: starterOnItsWay } : undefined,
          ...(look?.seal ? { seal: look.seal } : {}),
          error: notice ?? (listed.kind === "failed" ? listed.error : undefined),
          hint: tokenPay.swappedOnly
            ? "Your swap went through, so the USDC is in your wallet. Rip pays with it."
            : undefined,
        };
    }
  })();

  return (
    <>
      {tokenPay.sheet}
      <CheckoutView app={session?.app} screen={screen} network={NETWORK} on={on} />
    </>
  );
}
