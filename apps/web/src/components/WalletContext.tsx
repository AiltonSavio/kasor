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
import { starterIsFor } from "@/lib/ripAction";
import { connectDevWallet, DEV_WALLET_ENABLED } from "@/lib/wallet/dev";
import { DEMO_WALLET_NAME, DEV_WALLET_NAME } from "@/lib/wallet/names";
import type { AppWallet } from "@/lib/wallet/types";
import { rememberWalletAddress } from "@/lib/walletHint";

type Ctx = {
  wallet: AppWallet | undefined;
  /**
   * True until the page knows whether a remembered wallet comes back: on the server and the first render, then while a
   * remembered demo or dev wallet reconnects. The header holds the wallet's place meanwhile instead of offering Connect.
   */
  restoring: boolean;
  chooseWallet: (wallet: AppWallet | undefined) => void;
  /** The connect dialog, open from any screen. */
  connectOpen: boolean;
  openConnect: () => void;
  closeConnect: () => void;
  /** The account menu, open from the header's wallet button when a wallet is connected. */
  accountOpen: boolean;
  /** Opens the Account dialog; `showAddress` opens it with the full address shown, for a blocked clipboard. */
  openAccount: (showAddress?: boolean) => void;
  accountShowsAddress: boolean;
  closeAccount: () => void;
  /** Counts up when starter funds arrive, so a screen showing balances reads them again. */
  fundedTick: number;
  notifyFunded: () => void;
  /** True from a demo wallet's connection until its starter funds show in its balance (or fail), so no screen reads "$0" meanwhile. */
  starterOnItsWay: boolean;
  /** Names the demo wallet whose starter funds are on their way, or nothing when none are. */
  setStarterFor: (address: string | undefined) => void;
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
});

/** The connected wallet, shared by every page so a Loan screen can act for the Player. */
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
  // A starter delivery that never shows must not hold the screen on "Adding" forever.
  const setStarterFor = useCallback((address: string | undefined) => {
    clearTimeout(starterTimer.current);
    if (address) starterTimer.current = setTimeout(() => setStarterAddress(undefined), 40_000);
    setStarterAddress(address);
  }, []);
  const starterOnItsWay = starterIsFor(starterAddress, wallet?.address);
  // Every confirmed transaction may have moved the Player's USDC: the balances are read again without a reload.
  useEffect(() => onConfirmed(notifyFunded), [notifyFunded]);

  useEffect(() => {
    // Reconnect the dev wallet after a reload; browser wallets are connected from the Connect wallet button.
    const done = () => setRestoring(false);
    const back = (w: AppWallet) => {
      setWallet(w);
      rememberWalletAddress(w.address);
      done();
    };
    // A remembered wallet that does not come back is forgotten with its address. The next load's first paint reads both
    // (`headerHintScript`): left in place, every load would draw Your Cards and the address, then drop to Connect wallet.
    const gone = () => {
      try {
        localStorage.removeItem("kasor:wallet");
      } catch {
        // storage can be blocked
      }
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
    } catch {
      // storage can be blocked
    }
    done();
  }, []);

  // The wallet being left is told so (Disconnect, or another wallet chosen over it): Mobile Wallet Adapter keeps its approval
  // otherwise and would hand the same account back without opening the wallet app. Its failure changes nothing here.
  const connected = useRef<AppWallet>(undefined);
  connected.current = wallet;
  const chooseWallet = useCallback((w: AppWallet | undefined) => {
    const left = connected.current;
    if (left && left !== w) void left.disconnect?.().catch(() => undefined);
    setWallet(w);
    try {
      if (w?.name === DEV_WALLET_NAME) localStorage.setItem("kasor:wallet", "dev");
      else if (w?.name === DEMO_WALLET_NAME) localStorage.setItem("kasor:wallet", "demo");
      else localStorage.removeItem("kasor:wallet");
    } catch {
      // storage can be blocked
    }
    // only a wallet that comes back after a reload has its address remembered for the next first paint
    rememberWalletAddress(
      w?.name === DEV_WALLET_NAME || w?.name === DEMO_WALLET_NAME ? w.address : undefined,
    );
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
    ],
  );
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export const useWallet = () => useContext(WalletContext);
