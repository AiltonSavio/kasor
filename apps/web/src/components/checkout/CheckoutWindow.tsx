"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type CheckoutCard,
  checkoutApi,
  reportSale,
  type Waiting,
  type WindowSession,
} from "@/lib/checkout/api";
import { checkoutError, offeredPacks } from "@/lib/checkout/offer";
import { announceOpened, tellApp, type WindowContext } from "@/lib/checkout/tellApp";
import { NETWORK } from "@/lib/config";
import { walletChanged } from "@/lib/data/client";
import { usePackList } from "@/lib/data/packs";
import { useUsdcBalance } from "@/lib/data/wallet";
import { PackStillOpening, readBuyback, ripPack, sellCard } from "@/lib/flow";
import { CHECKOUT } from "@/lib/routes";
import { useRip } from "../RipProvider";
import { useWallet } from "../WalletContext";
import { type CheckoutMoves, type CheckoutScreen, CheckoutView } from "./CheckoutView";

const POLL_MS = 3000;
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** Runs one checkout window: opens or reads its session, rips with the site's own rip, sells or keeps, tells the app. */
export function CheckoutWindow() {
  const params = useSearchParams();
  const router = useRouter();
  const data = useQueryClient();
  const ripper = useRip();
  const { wallet, openConnect, starterOnItsWay } = useWallet();
  const { packs: onSale } = usePackList(undefined, { live: true });
  const { balance } = useUsdcBalance(wallet?.address);
  const ctx = useMemo<WindowContext>(
    () => ({
      mode: params.get("mode") === "redirect" ? "redirect" : "popup",
      nonce: params.get("nonce") ?? "",
    }),
    [params],
  );
  const [session, setSession] = useState<WindowSession>();
  const [failed, setFailed] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [stillOpening, setStillOpening] = useState(false);
  const [buyback, setBuyback] = useState<{ card: string; price: bigint }>();
  const [busy, setBusy] = useState<"selling" | "keeping">();
  const [saleError, setSaleError] = useState<string>();
  const [offer, setOffer] = useState<Waiting>();
  const [askedWaiting, setAskedWaiting] = useState<string>();
  const [skipped, setSkipped] = useState(false);
  const opened = useRef(false);

  /** Shows a session as this window's: its address names it, and a popup tells its opener. */
  const hold = useCallback(
    (s: WindowSession) => {
      setSession(s);
      announceOpened(ctx, s.id, s.returnUrl);
      const next = new URLSearchParams({ session: s.id, mode: ctx.mode, nonce: ctx.nonce });
      if (params.get("session") !== s.id) router.replace(`${CHECKOUT}?${next}`);
    },
    [ctx, params, router],
  );

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const id = params.get("session");
    const app = params.get("app");
    const returnUrl = params.get("return");
    const reference = params.get("ref") ?? undefined;
    const start = id
      ? checkoutApi.read(id)
      : app && returnUrl
        ? checkoutApi.open({ app, returnUrl, reference })
        : Promise.reject(new Error("This checkout link is missing its app."));
    start.then(hold, (error: unknown) => setFailed(error instanceof Error ? error.message : String(error)));
  }, [params, hold]);

  const state = session?.state;
  const sessionId = session?.id;
  const continuedIn = session?.continuedIn;

  // A paid pack still opening, or a sale the chain has not shown yet, is read again until it settles.
  const settling = state === "paid" || (state === "opened" && stillOpening) || Boolean(session?.salePending);
  useEffect(() => {
    if (!settling || !sessionId) return;
    const t = setInterval(() => {
      void checkoutApi.read(sessionId).then(setSession, () => undefined);
    }, POLL_MS);
    return () => clearInterval(t);
  }, [settling, sessionId]);

  useEffect(() => {
    if (state === "abandoned" && continuedIn) void checkoutApi.read(continuedIn).then(hold, () => undefined);
  }, [state, continuedIn, hold]);

  const card = session?.card;
  useEffect(() => {
    if (state !== "revealed" || !card || buyback?.card === card.address) return;
    let live = true;
    void readBuyback(card.address).then(
      (a) => live && setBuyback({ card: card.address, price: a.price }),
      (error: unknown) => live && setSaleError(checkoutError(error)),
    );
    return () => {
      live = false;
    };
  }, [state, card, buyback]);

  // A returning Player is offered the pack an earlier checkout of this app sold them, before a new one.
  useEffect(() => {
    if (state !== "opened" || !wallet || !sessionId || askedWaiting === wallet.address) return;
    setAskedWaiting(wallet.address);
    void checkoutApi.waiting(sessionId, wallet.address).then(
      (list) => setOffer(list[0]),
      () => undefined,
    );
  }, [state, wallet, sessionId, askedWaiting]);

  const offered = useMemo(() => offeredPacks(session?.packs ?? [], onSale ?? []), [session?.packs, onSale]);
  const returnUnchecked = params.get("return") ?? undefined;

  const on: CheckoutMoves = {
    back: () => {
      const status = failed && !session ? "failed" : "closed";
      tellApp(
        ctx,
        { session: session?.id ?? null, status, error: failed },
        session?.returnUrl,
        returnUnchecked,
      );
    },
    connect: openConnect,
    pay: (code) => {
      const pack = onSale?.find((p) => p.code === code);
      if (!session || !pack) return;
      if (!wallet) return openConnect();
      setNotice(undefined);
      const rip = ripper.begin(pack, { walletName: wallet.name, stayOnPage: true });
      void ripPack(wallet, pack, rip.setStage, (c) => rip.expect(c), { checkout: session.id })
        .then(async (reveal) => {
          setBuyback({ card: reveal.card.address, price: reveal.buyback });
          const shown: CheckoutCard = {
            address: reveal.card.address,
            name: reveal.card.name,
            imageUrl: reveal.card.imageUrl ?? null,
          };
          const fresh = await checkoutApi.read(session.id).catch(() => undefined);
          setSession(
            fresh?.state === "revealed"
              ? fresh
              : { ...session, state: "revealed", card: shown, wallet: wallet.address },
          );
          rip.deliver(reveal, () => undefined);
        })
        .catch((error: unknown) => {
          rip.fail();
          if (error instanceof PackStillOpening) setStillOpening(true);
          else setNotice(checkoutError(error));
        })
        .finally(() => void walletChanged(data, wallet.address));
    },
    sell: () => {
      if (!session?.card || !wallet) return;
      if (session.wallet && session.wallet !== wallet.address) {
        setSaleError(`This Card is in the wallet ${short(session.wallet)}. Connect that wallet to sell it.`);
        return;
      }
      const id = session.id;
      setBusy("selling");
      setSaleError(undefined);
      void sellCard(wallet, session.card.address, buyback?.price, (signature) => {
        void checkoutApi.sold(id, signature).catch(() => undefined);
      })
        .then(({ signature }) => reportSale(id, signature))
        .then(setSession)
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
        .then(setSession)
        .catch((error: unknown) => setSaleError(checkoutError(error)))
        .finally(() => setBusy(undefined));
    },
    continueWaiting: () => {
      if (!session || !offer) return;
      void checkoutApi
        .continueInto(session.id, offer.id)
        .then(() => checkoutApi.read(offer.id))
        .then((earlier) => {
          setOffer(undefined);
          hold(earlier);
        })
        .catch((error: unknown) => setNotice(checkoutError(error)));
    },
    skipWaiting: () => setSkipped(true),
    done: () => {
      if (!session) return;
      const status = session.state === "sold" ? "sold" : "kept";
      tellApp(ctx, { session: session.id, status, amount: session.sale?.amount }, session.returnUrl);
    },
  };

  const screen = ((): CheckoutScreen => {
    if (failed) return { kind: "failed", message: failed };
    if (!session) return { kind: "loading" };
    const shownCard = session.card;
    switch (session.state) {
      case "sold":
        return shownCard && session.sale
          ? { kind: "sold", card: shownCard, amount: BigInt(session.sale.amount) }
          : { kind: "loading" };
      case "kept":
        return shownCard ? { kind: "kept", card: shownCard } : { kind: "loading" };
      case "abandoned":
        return session.continuedIn
          ? { kind: "loading" }
          : { kind: "failed", message: `This checkout timed out. Open it again from ${session.app.name}.` };
      case "revealed":
        return shownCard
          ? {
              kind: "reveal",
              card: shownCard,
              buyback: buyback?.card === shownCard.address ? buyback.price : undefined,
              alwaysSell: session.alwaysSell,
              busy,
              error: saleError,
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
        return {
          kind: "packs",
          packs: offered,
          wallet: wallet ? { name: wallet.name, balance, adding: starterOnItsWay } : undefined,
          error: notice,
        };
    }
  })();

  return <CheckoutView app={session?.app} screen={screen} network={NETWORK} on={on} />;
}
