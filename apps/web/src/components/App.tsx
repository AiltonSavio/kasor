"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { stashReveal } from "@/lib/cardData";
import { CcError } from "@/lib/cc";
import { usdcBalance } from "@/lib/chain";
import { readClaimBalance } from "@/lib/claim";
import { NETWORK } from "@/lib/config";
import {
  awaitVerdict,
  describeError,
  NOTHING_PAID,
  nextInCategory,
  PackStillOpening,
  refusalMessage,
  ripPack,
} from "@/lib/flow";
import { browserStore } from "@/lib/history";
import { markJustRipped } from "@/lib/justRipped";
import { readLastPack, rememberPack } from "@/lib/lastPack";
import { formatUsdc } from "@/lib/money";
import { packArtFor } from "@/lib/packArt";
import { packFaceUrl } from "@/lib/packFace";
import { chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { chosenPack, firstChoice } from "@/lib/packSelection";
import type { Pack } from "@/lib/packs";
import { formatPrice } from "@/lib/packs";
import { runPageTransition } from "@/lib/pageTransition";
import { ripPurchaseMessage } from "@/lib/purchaseWords";
import { saveReceipt } from "@/lib/receipts";
import { ripAction } from "@/lib/ripAction";
import { ripTimingStart } from "@/lib/ripTiming";
import { cardPath, packPath } from "@/lib/routes";
import { expectShare, rememberShare } from "@/lib/shareSpace";
import { refreshPurchases, usePurchases } from "@/lib/usePurchases";
import { useGuide } from "./GuideProvider";
import { PackDetailScreen } from "./PackDetailScreen";
import { PackScreen } from "./PackScreen";
import { useRip } from "./RipProvider";
import { preloadRip3D } from "./rip3d/Rip3D";
import { ShareNotice } from "./ShareNotice";
import { useTokenPay } from "./TokenPaySheet";
import { useWallet } from "./WalletContext";

/** The pack the Player pressed Rip for, as drawn on this screen (the carousel's chosen pack, or the pack's own page). */
const pressedPack = (): HTMLElement | undefined =>
  [
    ...document.querySelectorAll<HTMLElement>(
      ".pack-lift.selected .pack-float > :first-child, .pack-page-art > :first-child",
    ),
  ].find((el) => el.getBoundingClientRect().width > 0);

const subscribeNothing = () => () => {};

/**
 * True while React draws the document's first HTML (on the server) and hydrates it; false when the app mounts later, after
 * Back or a link, where the router may hand back a page drawn earlier.
 */
const useFirstPaint = () =>
  useSyncExternalStore(
    subscribeNothing,
    () => false,
    () => true,
  );

/** The first screen: the pack carousel. A rip moves to the new Card's own screen. */
export function App({
  initialPackCode,
  initialPacks,
  lastPack,
  view = "carousel",
}: {
  initialPackCode?: string;
  /** The pack list the server had at hand, so the first HTML is the page; undefined on a cold server (the skeleton). */
  initialPacks?: Pack[];
  /** The request's last-pack cookie: the first paint opens on it, the server's HTML and its hydration alike. */
  lastPack?: string;
  view?: "carousel" | "pack";
} = {}) {
  const { wallet, openConnect, fundedTick, starterOnItsWay, setStarterFor } = useWallet();
  const { purchases } = usePurchases(wallet?.address);
  const walletNow = useRef(wallet?.address);
  const ripRun = useRef(0);
  walletNow.current = wallet?.address;
  const router = useRouter();
  const guide = useGuide();
  const ripper = useRip();
  const [error, setError] = useState<string | PackStillOpening>();
  /** A machine's refusal before any payment (sold out, paused); never another error. */
  const [refusal, setRefusal] = useState<string>();
  /** After a pack sold out or paused at Rip: the next pack of its category, offered under the message. */
  const [offer, setOffer] = useState<Pack>();
  const [leaving, setLeaving] = useState(false);
  /** What waits for the Player; undefined while it is read. */
  const [claimable, setClaimable] = useState<bigint>();
  // Read from storage before the first paint (not during render, which the server also does), so the place is kept from the start.
  const [shareExpected, setShareExpected] = useState(false);
  useLayoutEffect(() => {
    setShareExpected(expectShare(browserStore(), wallet?.address));
  }, [wallet]);
  const [packs, setPacks] = useState<Pack[] | undefined>(initialPacks);
  const [packsError, setPacksError] = useState(false);
  // The first chip and pack, from the address and the last pack: on the first paint the request's cookie, so the hydrated page is
  // the server's HTML; on a later mount this tab's own, which is newer than a page the router kept.
  const firstPaint = useFirstPaint();
  const chipParam = useSearchParams().get("c");
  const [first] = useState(() =>
    firstChoice(initialPacks ?? [], chipParam, firstPaint ? lastPack : readLastPack()),
  );
  /** The chosen pack, by its machine code: a position would name another machine once the list changes under it. */
  const [selected, setSelected] = useState(first.selected);
  /** Where the chosen pack stood, for when it drops out of the list: the pack that takes its place is shown. */
  const lastIndex = useRef(0);
  // The category chip, kept in the address as ?c=<id> so a reload or a shared link opens on it.
  const [chip, setChipState] = useState(first.chip);
  const chipRef = useRef(first.chip);
  const chosenByPlayer = useRef(false);
  const [balance, setBalance] = useState<bigint>();
  const [balanceError, setBalanceError] = useState<string>();

  const refreshClaim = useCallback(async () => {
    if (!wallet) return setClaimable(0n);
    try {
      const amount = await readClaimBalance(wallet.address);
      rememberShare(browserStore(), wallet.address, amount);
      setClaimable(amount);
    } catch {
      setClaimable(0n);
    }
  }, [wallet]);
  useEffect(() => {
    void refreshClaim();
  }, [refreshClaim]);

  const loadPacks = useCallback(async () => {
    setPacksError(false);
    try {
      const res = await fetch("/api/packs");
      const body = (await res.json()) as { packs?: Pack[] };
      if (!res.ok || !body.packs) throw new Error("no packs");
      const list = body.packs;
      setPacks(list);
      const shownNow = filterPacks(list, chipRef.current);
      const want = initialPackCode ?? readLastPack();
      if (!chosenByPlayer.current && want && shownNow.some((p) => p.code === want)) setSelected(want);
    } catch {
      setPacks(undefined);
      setPacksError(true);
    }
  }, [initialPackCode]);
  // A list the server drew this document with is the page already: asking again could only swap it after load. A list from a page
  // the router kept may be old, so a later mount asks again.
  const served = useRef(initialPacks !== undefined && firstPaint);
  useEffect(() => {
    if (!served.current) void loadPacks();
  }, [loadPacks]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a different wallet clears the figure
  useEffect(() => {
    setBalance(undefined);
    setBalanceError(undefined);
  }, [wallet]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: starter funds trigger a fresh balance read
  useEffect(() => {
    if (!wallet) return;
    let current = true;
    void usdcBalance(wallet.address).then(
      (amount) => {
        if (!current) return;
        setBalance(amount);
        setBalanceError(undefined);
      },
      () => {
        if (current) setBalanceError("Could not read your USDC balance. Try again in a moment.");
      },
    );
    return () => {
      current = false;
    };
  }, [wallet, fundedTick]);

  const shown = useMemo(() => (packs ? filterPacks(packs, chip) : undefined), [packs, chip]);
  const chips = useMemo(() => chipsFor(packs ?? [], chip), [packs, chip]);
  const pack = shown ? chosenPack(shown, selected, lastIndex.current) : undefined;
  const index = pack && shown ? shown.indexOf(pack) : 0;
  lastIndex.current = index;
  const setIndex = (next: number) => {
    chosenByPlayer.current = true;
    setSelected(shown?.[next]?.code);
  };
  const setChip = (id: string) => {
    if (id === chipRef.current) return;
    const next = packs ? filterPacks(packs, id) : [];
    chipRef.current = id;
    setChipState(id);
    setSelected(next[indexAfterChip(pack?.code, next)]?.code);
    const url = new URL(window.location.href);
    if (id === "all") url.searchParams.delete("c");
    else url.searchParams.set("c", id);
    window.history.replaceState(null, "", url);
  };
  useEffect(() => {
    if (pack) rememberPack(pack.code);
  }, [pack]);
  // The rip's 3D code and the chosen pack's texture load while the Player looks, so a first rip opens on its pack at once.
  const warmName = pack?.name;
  const warmPrice = pack?.price;
  const warmCategory = pack?.category.label;
  useEffect(() => {
    if (warmPrice === undefined) return;
    const t = setTimeout(() => {
      preloadRip3D().catch(() => undefined);
      packFaceUrl(
        packArtFor({ name: warmName, price: warmPrice, category: warmCategory }),
        warmPrice,
        warmCategory,
      ).catch(() => undefined);
    }, 600);
    return () => clearTimeout(t);
  }, [warmName, warmPrice, warmCategory]);
  const action = ripAction({
    price: pack?.price,
    hasWallet: wallet !== undefined,
    balance,
    leaving,
    starterOnItsWay,
    swaps: NETWORK === "mainnet",
  });
  // The starter funds are on their way until they show in the balance.
  useEffect(() => {
    if (starterOnItsWay && balance !== undefined && balance > 0n) setStarterFor(undefined);
  }, [starterOnItsWay, balance, setStarterFor]);

  /** Rips `chosen`, paying with the wallet's USDC; answers whether the pack was bought. */
  const ripPackNow = async (chosen: Pack): Promise<boolean> => {
    if (!wallet) {
      openConnect();
      return false;
    }
    // a new tap: the watch of an earlier rip must not write its outcome over this one
    const run = ++ripRun.current;
    tokenPay.forget();
    setError(undefined);
    setRefusal(undefined);
    setOffer(undefined);
    // The first purchase on this device shows the guide first, before any wallet approval; a skip counts as seen.
    // Closing the guide without a step that says so (the X, Escape, a tap beside it, Back) cancels the purchase: nothing is spent.
    if ((await guide.beforePurchase()) === "cancel") return false;
    // The chosen pack lifts and the others fade (a moment), then the rip screen takes over with the same pack.
    ripTimingStart();
    setLeaving(true);
    await new Promise((resolve) => setTimeout(resolve, 260));
    // The 3D rip takes the window: the Player tears the pack while the payment goes through.
    const rip = ripper.begin(chosen, { walletName: wallet.name, from: pressedPack() });
    setLeaving(false);
    refreshPurchases(wallet.address);
    try {
      const reveal = await ripPack(
        wallet,
        chosen,
        (stage) => rip.setStage(stage),
        (card) => {
          // While Collector Crypt prices the Card: its facts for the rip's three lines, and its screen's code and data.
          rip.expect(card);
          router.prefetch(cardPath(card.address));
        },
      );
      // The Player switched wallets while the pack opened: the Card is the first wallet's, and this tab must not carry the
      // other wallet to it. The server has it; that wallet's Your Cards shows it.
      if (walletNow.current !== wallet.address) {
        rip.fail();
        return false;
      }
      stashReveal(reveal);
      saveReceipt(reveal.card.address, "purchase", reveal.paymentSignature);
      // The Card's screen offers Keep, Sell and Borrow and trade, once, because it was just ripped.
      markJustRipped(sessionStorage, reveal.card.address, wallet.address, reveal.purchaseId);
      // The rip covers the window and lands on the Card's screen itself: the move there is a plain navigation, never a page
      // transition, which would cross-fade and shift the rip.
      rip.deliver(reveal, () => router.push(cardPath(reveal.card.address)));
      return true;
    } catch (e) {
      rip.fail();
      if (e instanceof CcError && e.refusal) {
        // The machine refused before any payment: the Player reads that it sold out or is paused, and is offered the next pack of
        // its category. The server remembers the answer, so the pack stays off the list.
        setRefusal(refusalMessage(e.refusal, chosen.name));
        setOffer(packs ? nextInCategory(packs, chosen.code) : undefined);
        void fetch("/api/packs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: chosen.code, refusal: e.refusal }),
        }).catch(() => undefined);
        void loadPacks();
      } else {
        setError(e instanceof PackStillOpening ? e : describeError(e));
        // The rip stopped waiting, the server did not: when it reaches a verdict the page says so.
        if (e instanceof PackStillOpening) {
          void awaitVerdict(e.purchaseId).then((outcome) => {
            refreshPurchases(wallet.address);
            // only for the rip that started this watch, and only while its wallet is still the one on the page
            if (ripRun.current !== run || walletNow.current !== wallet.address) return;
            if (outcome === "nothing-paid") setError(NOTHING_PAID);
            else if (outcome === "settled") setError(undefined);
          });
        }
      }
      return false;
    } finally {
      refreshPurchases(wallet.address);
    }
  };

  // Short of USDC on mainnet: the Player swaps a token they hold into it (the first approval), then rips (the second).
  const swapFor = useRef<Pack>(undefined);
  const tokenPay = useTokenPay({
    wallet,
    rip: async () => (swapFor.current ? ripPackNow(swapFor.current) : false),
  });
  const payWithToken = async (chosen: Pack) => {
    // The first purchase's guide comes before the first approval, which is now the swap's.
    if ((await guide.beforePurchase()) === "cancel") return;
    swapFor.current = chosen;
    tokenPay.show(BigInt(chosen.price) * 1_000_000n);
  };

  // A payment in flight or a paid pack not yet opened, as the server knows it: Rip waits for it on every tab and device.
  const pending = purchases?.find((p) => p.locksWallet);
  const message = ripPurchaseMessage(pending, error ?? refusal, Date.now(), balanceError);
  const rip = {
    label: action.label,
    disabled: action.disabled || pending !== undefined,
    onRip: (chosen: Pack) => void (action.offer ? payWithToken(chosen) : ripPackNow(chosen)),
    hint: message.hint ? (
      <p className="muted pack-hint" aria-live="polite">
        {message.hint}
      </p>
    ) : tokenPay.swappedOnly && !pending && !action.offer ? (
      <p className="muted pack-hint" aria-live="polite">
        Your swap went through, so the USDC is in your wallet. Rip pays with it.
      </p>
    ) : !message.error && !pending && action.offer && balance !== undefined ? (
      <p className="muted pack-hint">
        You have {formatUsdc(balance)} in USDC. You can pay with any token you hold.
      </p>
    ) : !message.error && !pending && action.note === "short" && pack ? (
      <p className="muted pack-hint">
        This pack costs {formatPrice(pack.price)}. Your balance is{" "}
        {balance !== undefined ? formatUsdc(balance) : "unknown"}.
      </p>
    ) : undefined,
  };

  if (view === "pack") {
    // The pack's own address names the pack; the list only supplies its facts.
    const named = packs?.find((p) => p.code === initialPackCode);
    return (
      <>
        {tokenPay.sheet}
        <PackDetailScreen
          pack={named}
          loading={packs === undefined && !packsError}
          rip={rip}
          error={message.error}
          refusal={refusal}
          offer={
            offer
              ? {
                  pack: offer,
                  onTake: () => {
                    setError(undefined);
                    setRefusal(undefined);
                    setOffer(undefined);
                    router.push(packPath(offer.code));
                  },
                }
              : undefined
          }
        />
      </>
    );
  }

  return (
    <>
      {tokenPay.sheet}
      <PackScreen
        packs={shown}
        total={packs?.length ?? 0}
        chips={chips}
        chip={chip}
        onChip={setChip}
        packsError={packsError}
        onRetryPacks={() => void loadPacks()}
        index={index}
        onIndex={setIndex}
        onOpen={(opened) => {
          // the pack that was tapped glides to the pack page's picture
          const el = document.querySelector<HTMLElement>(".carousel-item .pack-lift.selected .pack-img");
          runPageTransition(
            () => router.push(packPath(opened.code)),
            el ? { hero: { el, name: "pack-art" } } : {},
          );
        }}
        collect={<ShareNotice amount={claimable} expected={shareExpected} />}
        rip={rip}
        error={message.error}
        offer={
          offer
            ? {
                pack: offer,
                onTake: () => {
                  setError(undefined);
                  setRefusal(undefined);
                  setOffer(undefined);
                  chosenByPlayer.current = true;
                  setSelected(offer.code);
                },
              }
            : undefined
        }
        leaving={leaving}
      />
    </>
  );
}
