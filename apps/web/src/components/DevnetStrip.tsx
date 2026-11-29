"use client";

/**
 * The sandbox line at the foot of every screen: a button for starter funds
 * or devnet USDC, and a note on the demo wallet. Absent without a wallet.
 */
import { Pending } from "./Pending";
import { MAINNET, useFunds } from "./useFunds";
import { useWallet } from "./WalletContext";

/** Nothing on mainnet: no starter funds, no devnet USDC, no demo wallet, so no element and no funds read. */
export function DevnetStrip() {
  return MAINNET ? null : <DevnetLine />;
}

function DevnetLine() {
  const { wallet, chooseWallet } = useWallet();
  const { busy, error, starter, faucet, fundingAction, faucetAmount } = useFunds();

  const forget = async () => {
    const { forgetDemoWallet } = await import("@/lib/wallet/demo");
    forgetDemoWallet();
    chooseWallet(undefined);
  };

  if (!wallet) return null;
  return (
    <div className="devnet">
      {fundingAction === "starter" ? (
        <button type="button" className="btn secondary small" onClick={starter} disabled={busy}>
          {busy ? <Pending>Getting starter funds</Pending> : "Get starter funds"}
        </button>
      ) : fundingAction === "faucet" ? (
        <button type="button" className="btn secondary small" onClick={faucet} disabled={busy}>
          Get {faucetAmount.toString()} devnet USDC
        </button>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {wallet.name === "Demo wallet" ? (
        <p className="muted demo-note">
          Demo wallet: a throwaway devnet wallet kept in this browser, with no real value.{" "}
          <button type="button" className="link" onClick={forget}>
            Forget it
          </button>
        </p>
      ) : null}
    </div>
  );
}
