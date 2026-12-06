import { NETWORK, RPC_URL } from "../config";

export const builder = process.env.NEXT_PUBLIC_PM_CREATOR;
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
