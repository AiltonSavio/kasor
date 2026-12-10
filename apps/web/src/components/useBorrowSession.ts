"use client";

import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type BorrowPorts, browserPorts } from "@/lib/borrowSession/ports";
import { type BorrowSession, type BorrowState, openBorrowSession } from "@/lib/borrowSession/session";
import { cardLoanRead } from "@/lib/data/cards";
import { SHOWN_FOR } from "@/lib/data/client";
import { packListRead } from "@/lib/data/packs";
import { usdcRead } from "@/lib/data/wallet";
import { packTerms } from "@/lib/ripAgain";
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
  const client = useQueryClient();
  useEffect(() => {
    // A pack's check reads the wallet's USDC afresh through the page's cache, so the screens see the same answer.
    const usdc = (player: string) => client.fetchQuery({ ...usdcRead(player), staleTime: 0 });
    // And the pack's price: what the Draw signs is never taken from a saved copy of the list.
    const pack = async (code: string) => {
      const listed = (await client.fetchQuery({ ...packListRead(), staleTime: 0 })).find(
        (p) => p.code === code,
      );
      return listed && packTerms(listed);
    };
    const ports = given ?? browserPorts({ externals: { pack: { usdc, pack } } });
    // The session's first read (is the Card deposited?) takes the Loan the Card's screen read a moment ago.
    let arriving = true;
    const loan: BorrowPorts["card"]["loan"] = (asked) => {
      if (!arriving) return ports.card.loan(asked);
      arriving = false;
      const held = client.getQueryState(cardLoanRead(asked).queryKey);
      if (
        held?.data === undefined ||
        held.isInvalidated ||
        Date.now() - held.dataUpdatedAt > SHOWN_FOR.loanArrival
      )
        return ports.card.loan(asked);
      return Promise.resolve(held.data ?? undefined);
    };
    const opened = openBorrowSession(card, { ...ports, card: { ...ports.card, loan } }, latestWallet.current);
    setSession(opened);
    return () => opened.close();
  }, [card, given, client]);
  useSyncExternalStore(
    session.watch,
    () => session.state,
    () => session.state,
  );
  useEffect(() => session.account(wallet), [session, wallet]);
  return session;
}
