import { NETWORK, RPC_URL } from "../config";
import { connect } from "./client";
export const builder = process.env.NEXT_PUBLIC_PM_CREATOR;
/** The SDK's connection takes an absolute address only, and the browser's RPC is the proxy's path on this page's origin. */
export const rpcEndpoint = (
  rpc: string = RPC_URL,
  origin: string | undefined = typeof window === "undefined" ? undefined : window.location.origin,
) => (origin && rpc.startsWith("/") ? new URL(rpc, origin).href : rpc);
export const marketClient = () => connect(NETWORK, rpcEndpoint());
