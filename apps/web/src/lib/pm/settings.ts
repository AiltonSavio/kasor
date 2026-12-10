import { NETWORK, RPC_URL } from "../config";
import { networkHides } from "../hidden";

/** Kasor's pm-AMM markets: none on a network that hides prediction markets, whatever the setting says. */
export const builder = networkHides(NETWORK, "predictions") ? undefined : process.env.NEXT_PUBLIC_PM_CREATOR;
export const rpcEndpoint = (
  rpc: string = RPC_URL,
  origin: string | undefined = typeof window === "undefined" ? undefined : window.location.origin,
) => (origin && rpc.startsWith("/") ? new URL(rpc, origin).href : rpc);
export function memoClient<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => {
    made ??= make().catch((e) => {
      made = undefined;
      throw e;
    });
    return made;
  };
}
export const marketClient = memoClient(async () =>
  (await import("./client")).connect(NETWORK, rpcEndpoint()),
);
