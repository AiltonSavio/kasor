import { useEffect, useState } from "react";
import { type PhoenixAccountStatus, phoenixAccountStatus } from "./phoenix";
import { fetchPhoenixMarkPrice, fetchPhoenixTraderState } from "./phoenixDeps";

export function usePhoenixAccount(wallet: string | undefined, enabled: boolean) {
  const [state, setState] = useState<{ status?: PhoenixAccountStatus; solPrice?: bigint }>({});
  useEffect(() => {
    setState({});
    if (!enabled || !wallet) return;
    let live = true;
    void (async () => {
      const [status, solPrice] = await Promise.all([
        fetchPhoenixTraderState(wallet)
          .then(phoenixAccountStatus)
          .catch(() => undefined),
        fetchPhoenixMarkPrice("SOL").catch(() => undefined),
      ]);
      if (live) setState({ status, solPrice });
    })();
    return () => {
      live = false;
    };
  }, [wallet, enabled]);
  return state;
}
