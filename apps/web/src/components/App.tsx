"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { stashReveal } from "@/lib/cardData";
import { CcError } from "@/lib/cc";
import { usdcBalance } from "@/lib/chain";
import { collectClaim, readClaimBalance } from "@/lib/claim";
import { describeError, emptyPackMessage, type RipStage, ripPack } from "@/lib/flow";
import { readLastPack, rememberPack } from "@/lib/lastPack";
import { formatUsdc } from "@/lib/money";
import { accentFor, type Pack } from "@/lib/packs";
import { markRisen, tearDuration } from "@/lib/ripMotion";
import { cardPath, packPath } from "@/lib/routes";
import { Collect } from "./Collect";
import { useGuide } from "./GuideProvider";
import { PackArt } from "./PackArt";
import { PackDetailScreen } from "./PackDetailScreen";
import { PackScreen } from "./PackScreen";
import { SiteHeader } from "./SiteHeader";
import { Tear } from "./Tear";
import { useWallet } from "./WalletContext";

const STAGES: Record<RipStage, string> = {
  paying: "Approve in your wallet",
  opening: "Opening your pack",
  pricing: "Opening your pack",
};

type Screen = { name: "start" } | { name: "ripping"; stage: RipStage; pack: Pack; tearing?: boolean };

/** The first screen: the pack carousel. A rip moves to the new Card's own screen. */
export function App({
  initialPackCode,
  view = "carousel",
}: {
  initialPackCode?: string;
  view?: "carousel" | "pack";
} = {}) {
  const { wallet, openConnect, fundedTick } = useWallet();
  const router = useRouter();
  const guide = useGuide();
  const [screen, setScreen] = useState<Screen>({ name: "start" });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [claimable, setClaimable] = useState<bigint>(0n);
  const [packs, setPacks] = useState<Pack[]>();
  const [packsError, setPacksError] = useState(false);
  const [index, setIndexState] = useState(0);
  const chosenByPlayer = useRef(false);
  const setIndex = useCallback((next: number) => {
    chosenByPlayer.current = true;
    setIndexState(next);
  }, []);
  const [balance, setBalance] = useState<bigint>();

  const refreshClaim = useCallback(async () => {
    if (!wallet) return setClaimable(0n);
    try {
      setClaimable(await readClaimBalance(wallet.address));
    } catch {
      setClaimable(0n);
    }
  }, [wallet]);
  useEffect(() => {
    void refreshClaim();
  }, [refreshClaim]);

  const collect = async () => {
    if (!wallet) return;
    setBusy(true);
    setError(undefined);
    try {
      await collectClaim(wallet);
      await refreshClaim();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const loadPacks = useCallback(async () => {
    setPacksError(false);
    try {
      const res = await fetch("/api/packs");
      const body = (await res.json()) as { packs?: Pack[] };
      if (!res.ok || !body.packs) throw new Error("no packs");
      const list = body.packs;
      setPacks(list);
      const want = initialPackCode ?? readLastPack();
      const wanted = want ? list.findIndex((p) => p.code === want) : -1;
      setIndexState((i) =>
        wanted >= 0 && !chosenByPlayer.current ? wanted : Math.min(i, Math.max(0, list.length - 1)),
      );
    } catch {
      setPacks(undefined);
      setPacksError(true);
    }
  }, [initialPackCode]);
  useEffect(() => {
    void loadPacks();
  }, [loadPacks]);

  const refreshBalance = useCallback(async () => {
    if (wallet) {
      setBalance(await usdcBalance(wallet.address));
    }
  }, [wallet]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different wallet clears the figure
  useEffect(() => {
    setBalance(undefined);
  }, [wallet]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `fundedTick` is the signal to read the balance again
  useEffect(() => {
    refreshBalance().catch(() => setError("Could not read your USDC balance. Try again in a moment."));
  }, [refreshBalance, fundedTick]);

  const pack = packs?.[index];
  useEffect(() => {
    if (pack) rememberPack(pack.code);
  }, [pack]);
  const price = pack ? BigInt(pack.price) * 1_000_000n : undefined;
  const afford = balance !== undefined && price !== undefined && balance >= price;
  const needMore =
    price !== undefined && balance !== undefined && balance < price ? price - balance : undefined;

  const ripPackNow = async (chosen: Pack) => {
    if (!wallet) return openConnect();
    setError(undefined);
    // The first purchase on this device shows the guide first, before any wallet approval; a skip counts as seen.
    await guide.beforePurchase(async () => undefined);
    // The chosen pack lifts and the others fade (a moment), then the rip screen takes over with the same pack.
    setLeaving(true);
    await new Promise((resolve) => setTimeout(resolve, 260));
    setScreen({ name: "ripping", stage: "paying", pack: chosen });
    setLeaving(false);
    try {
      const reveal = await ripPack(wallet, [chosen.code], (stage) =>
        setScreen({ name: "ripping", stage, pack: chosen }),
      );
      stashReveal(reveal);
      markRisen(sessionStorage, reveal.card.address);
      // The pack tears and the light comes up, then the Card's own screen takes over with the slab rising.
      setScreen({ name: "ripping", stage: "pricing", pack: chosen, tearing: true });
      await new Promise((resolve) =>
        setTimeout(resolve, tearDuration(window.matchMedia("(prefers-reduced-motion: reduce)").matches)),
      );
      router.push(cardPath(reveal.card.address));
    } catch (e) {
      if (e instanceof CcError && e.machineEmpty) {
        setError(emptyPackMessage(chosen.name));
        void fetch("/api/packs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: chosen.code }),
        }).catch(() => undefined);
        void loadPacks();
      } else {
        setError(describeError(e));
      }
      setScreen({ name: "start" });
    }
  };

  if (screen.name === "ripping") {
    return (
      <div className="page">
        <SiteHeader />
        <main className="screen">
          {screen.tearing ? (
            <Tear pack={screen.pack} accent={accentFor(screen.pack.price)} />
          ) : (
            <div className="ripping-pack">
              <PackArt pack={screen.pack} accent={accentFor(screen.pack.price)} />
            </div>
          )}
          <div className="below center">
            <h1 className="title">{screen.tearing ? "Here it comes" : "Opening your pack"}</h1>
            <p className="subtitle" aria-live="polite">
              {screen.tearing ? "\u00a0" : STAGES[screen.stage]}
            </p>
          </div>
        </main>
      </div>
    );
  }

  const rip = {
    label: pack
      ? wallet && needMore !== undefined
        ? `Need ${formatUsdc(needMore)} more`
        : `Rip · $${pack.price}`
      : "Rip",
    disabled: busy || leaving || (wallet !== undefined && !afford),
    onRip: ripPackNow,
    hint:
      wallet && needMore !== undefined ? (
        <p className="muted pack-hint">
          This pack costs ${pack?.price}. Your balance is{" "}
          {balance !== undefined ? formatUsdc(balance) : "unknown"}.
        </p>
      ) : undefined,
  };

  if (view === "pack") {
    // The pack's own address names the pack; the list only supplies its facts.
    const named = packs?.find((p) => p.code === initialPackCode);
    return (
      <PackDetailScreen pack={named} loading={packs === undefined && !packsError} rip={rip} error={error} />
    );
  }

  return (
    <PackScreen
      packs={packs}
      packsError={packsError}
      onRetryPacks={() => void loadPacks()}
      index={index}
      onIndex={setIndex}
      onOpen={(opened) => router.push(packPath(opened.code))}
      collect={<Collect amount={claimable} busy={busy} onCollect={collect} />}
      rip={rip}
      error={error}
      leaving={leaving}
    />
  );
}
