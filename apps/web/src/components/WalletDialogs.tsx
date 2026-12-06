"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import { useWallet } from "./WalletContext";

const Connect = lazy(() => import("./ConnectDialog").then((m) => ({ default: m.ConnectDialog })));
const Account = lazy(() => import("./AccountDialog").then((m) => ({ default: m.AccountDialog })));

// A dialog stays mounted after its first open so closing it returns focus to its trigger.
export function WalletDialogs() {
  const { connectOpen, accountOpen } = useWallet();
  const [openedConnect, setOpenedConnect] = useState(false);
  const [openedAccount, setOpenedAccount] = useState(false);
  useEffect(() => {
    if (connectOpen) setOpenedConnect(true);
    if (accountOpen) setOpenedAccount(true);
  }, [connectOpen, accountOpen]);
  return (
    <>
      <Suspense fallback={null}>{connectOpen || openedConnect ? <Connect /> : null}</Suspense>
      <Suspense fallback={null}>{accountOpen || openedAccount ? <Account /> : null}</Suspense>
    </>
  );
}
