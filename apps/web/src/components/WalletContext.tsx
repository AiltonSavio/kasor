"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { onConfirmed } from "@/lib/confirmed";
import { starterIsFor } from "@/lib/starterFor";
import { connectDevWallet, DEV_WALLET_ENABLED } from "@/lib/wallet/dev";
import { reconnectStandardWallet } from "@/lib/wallet/standard";
import type { AppWallet } from "@/lib/wallet/types";
import { rememberedAs, rememberedStandardWallet, rememberWalletAddress } from "@/lib/walletHint";

type Ctx = {
  wallet: AppWallet | undefined;
  restoring: boolean;
  chooseWallet: (wallet: AppWallet | undefined) => void;
  connectOpen: boolean;
  openConnect: () => void;
  closeConnect: () => void;
  accountOpen: boolean;
  openAccount: (showAddress?: boolean) => void;
  accountShowsAddress: boolean;
  closeAccount: () => void;
  fundedTick: number;
  notifyFunded: () => void;
  starterOnItsWay: boolean;
  setStarterFor: (address: string | undefined) => void;
  starterRefusal: string | undefined;
  refuseStarter: (address: string, message: string) => void;
};

export const WalletContext = createContext<Ctx>({
  wallet: undefined,
  restoring: false,
  chooseWallet: () => undefined,
  connectOpen: false,
  openConnect: () => undefined,
  closeConnect: () => undefined,
  accountOpen: false,
  openAccount: () => undefined,
  accountShowsAddress: false,
  closeAccount: () => undefined,
  fundedTick: 0,
  notifyFunded: () => undefined,
  starterOnItsWay: false,
  setStarterFor: () => undefined,
  starterRefusal: undefined,
  refuseStarter: () => undefined,
});

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<AppWallet>();
  const [restoring, setRestoring] = useState(true);
  const [connectOpen, setConnectOpen] = useState(false);
  const openConnect = useCallback(() => setConnectOpen(true), []);
  const closeConnect = useCallback(() => setConnectOpen(false), []);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountShowsAddress, setAccountShowsAddress] = useState(false);
  const openAccount = useCallback((showAddress = false) => {
    setAccountShowsAddress(showAddress);
    setAccountOpen(true);
  }, []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);
  const [fundedTick, setFundedTick] = useState(0);
  const notifyFunded = useCallback(() => setFundedTick((n) => n + 1), []);
  const [starterAddress, setStarterAddress] = useState<string>();
  const starterTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const setStarterFor = useCallback((address: string | undefined) => {
    clearTimeout(starterTimer.current);
    if (address) starterTimer.current = setTimeout(() => setStarterAddress(undefined), 40_000);
    setStarterAddress(address);
  }, []);
  const starterOnItsWay = starterIsFor(starterAddress, wallet?.address);
  const [refused, setRefused] = useState<{ address: string; message: string }>();
  const refuseStarter = useCallback(
    (address: string, message: string) => setRefused({ address, message }),
    [],
  );
  const starterRefusal = starterIsFor(refused?.address, wallet?.address) ? refused?.message : undefined;
  useEffect(() => onConfirmed(notifyFunded), [notifyFunded]);

  // Once per page: development's strict mode runs effects twice, and a wallet is asked for its account once.
  const restoreStarted = useRef(false);
  // A wallet chosen while the remembered one was still being asked wins over its late answer.
  const chosen = useRef(false);
  useEffect(() => {
    if (restoreStarted.current) return;
    restoreStarted.current = true;
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && /^kasor:(prediction|pm-devnet|pm-mainnet|world-sim):/.test(key))
          localStorage.removeItem(key);
      }
    } catch {}
    const done = () => setRestoring(false);
    const back = (w: AppWallet) => {
      if (chosen.current) return done();
      setWallet(w);
      rememberWalletAddress(w.address);
      done();
    };
    const gone = () => {
      if (chosen.current) return done();
      try {
        localStorage.removeItem("kasor:wallet");
      } catch {}
      rememberWalletAddress(undefined);
      done();
    };
    try {
      const remembered = localStorage.getItem("kasor:wallet");
      if (process.env.NEXT_PUBLIC_NETWORK !== "mainnet" && remembered === "demo") {
        import("@/lib/wallet/demo").then((m) => {
          if (!m.hasDemoWallet()) return gone();
          m.openDemoWallet().then(back, gone);
        }, gone);
        return;
      }
      if (DEV_WALLET_ENABLED && remembered === "dev") {
        connectDevWallet().then((w) => (w ? back(w) : gone()), gone);
        return;
      }
      const browserWallet = rememberedStandardWallet(remembered);
      if (browserWallet !== undefined) {
        // A wallet that did not answer in time stays remembered: this load shows Connect, the next one asks again.
        reconnectStandardWallet(browserWallet).then(
          (w) => (w === "unanswered" ? done() : w ? back(w) : gone()),
          gone,
        );
        return;
      }
    } catch {}
    done();
  }, []);

  // The wallet being left is told so (Disconnect, or another wallet chosen over it): Mobile Wallet Adapter keeps its approval
  // otherwise and would hand the same account back without opening the wallet app. Its failure changes nothing here.
  const connected = useRef<AppWallet>(undefined);
  connected.current = wallet;
  const chooseWallet = useCallback((w: AppWallet | undefined) => {
    chosen.current = true;
    const left = connected.current;
    if (left && left !== w) void left.disconnect?.().catch(() => undefined);
    setWallet(w);
    try {
      if (w) localStorage.setItem("kasor:wallet", rememberedAs(w));
      else localStorage.removeItem("kasor:wallet");
    } catch {}
    rememberWalletAddress(w?.address);
  }, []);

  const value = useMemo(
    () => ({
      wallet,
      restoring,
      chooseWallet,
      connectOpen,
      openConnect,
      closeConnect,
      accountOpen,
      accountShowsAddress,
      openAccount,
      closeAccount,
      fundedTick,
      notifyFunded,
      starterOnItsWay,
      setStarterFor,
      starterRefusal,
      refuseStarter,
    }),
    [
      wallet,
      restoring,
      chooseWallet,
      connectOpen,
      openConnect,
      closeConnect,
      accountOpen,
      accountShowsAddress,
      openAccount,
      closeAccount,
      fundedTick,
      notifyFunded,
      starterOnItsWay,
      setStarterFor,
      starterRefusal,
      refuseStarter,
    ],
  );
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export const useWallet = () => useContext(WalletContext);
