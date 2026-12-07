"use client";

import { lazy, Suspense, useState } from "react";
import { useWallet } from "./WalletContext";

const ConnectDialog = lazy(() => import("./ConnectDialog").then((m) => ({ default: m.ConnectDialog })));
const AccountDialog = lazy(() => import("./AccountDialog").then((m) => ({ default: m.AccountDialog })));

/**
 * The connect and account dialogs, each loaded the first time it opens: a screen does not carry them until the Player
 * asks. Once loaded each stays, so it can close as it always has.
 */
export function WalletDialogs() {
  const { connectOpen, accountOpen } = useWallet();
  const [connectAsked, setConnectAsked] = useState(false);
  const [accountAsked, setAccountAsked] = useState(false);
  if (connectOpen && !connectAsked) setConnectAsked(true);
  if (accountOpen && !accountAsked) setAccountAsked(true);
  return (
    <Suspense fallback={null}>
      {connectAsked || connectOpen ? <ConnectDialog /> : null}
      {accountAsked || accountOpen ? <AccountDialog /> : null}
    </Suspense>
  );
}
