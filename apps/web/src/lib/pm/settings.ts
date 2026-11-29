import { NETWORK, RPC_URL } from "../config";
import { connect } from "./client";
export const builder = process.env.NEXT_PUBLIC_PM_CREATOR;
export const marketClient = () => connect(NETWORK, RPC_URL);
