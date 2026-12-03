"use client";

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type BorrowPorts, browserPorts } from "@/lib/borrowSession/ports";
import { type BorrowSession, type BorrowState, openBorrowSession } from "@/lib/borrowSession/session";
import type { AppWallet } from "@/lib/wallet/types";

/** The ports a Borrow session runs on: the browser's, unless a test or a fixture page provides its own. */
export const BorrowPortsContext = createContext<BorrowPorts | undefined>(undefined);

const READING: BorrowState = { at: "reading" };

/** What the screen holds before its session is open: it reads, and every move waits for the session. */
const NOT_OPEN: BorrowSession = {
  state: READING,
  watch: () => () => {},
  act: () => {},
  account: () => {},
  refresh: () => {},
  close: () => {},
};

/**
 * One Borrow session for the Card on screen, opened by the mount that shows it and closed when that mount goes (so a
 * Strict Mode remount opens a fresh one). It follows the connected wallet.
 */
export function useBorrowSession(card: string, wallet: AppWallet | undefined): BorrowSession {
  const given = useContext(BorrowPortsContext);
  const [session, setSession] = useState<BorrowSession>(NOT_OPEN);
  const latestWallet = useRef(wallet);
  latestWallet.current = wallet;
  useEffect(() => {
    const opened = openBorrowSession(card, given ?? browserPorts(), latestWallet.current);
    setSession(opened);
    return () => opened.close();
  }, [card, given]);
  useSyncExternalStore(
    session.watch,
    () => session.state,
    () => session.state,
  );
  useEffect(() => session.account(wallet), [session, wallet]);
  return session;
}
