// Read-only: prints how much Collector Crypt's buyback can still pay out of its treasury, and the floor under which
// Kasor's server alerts once a day and Sell is paused for any Card priced above what is left. Nothing is signed or sent.
//   [NETWORK=mainnet|devnet] [MAINNET_RPC_URL=<url>] [SALE_ALLOWANCE_FLOOR_USDC=<whole USDC>] pnpm exec tsx scripts/check-sale-allowance.ts
import { readTokenAllowance } from "@kasor/service";
import { NETWORKS } from "../src/lib/config";
import { CC_POLICY } from "../src/lib/saleSwap";
import {
  allowanceFloor,
  allowanceOf,
  CC_TREASURY,
  treasuryReader,
  usdcWords,
} from "../src/server/saleAllowance";

const network = process.env.NETWORK === "devnet" ? "devnet" : "mainnet";
const url =
  network === "mainnet"
    ? (process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com")
    : (process.env.DEVNET_RPC_URL ?? NETWORKS.devnet.rpc);
const rpc = async <T>(method: string, params: unknown[]): Promise<T> => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error || json.result === undefined)
    throw new Error(`${method}: ${json.error?.message ?? res.status}`);
  return json.result;
};

const treasury = CC_TREASURY[network];
const account = await treasuryReader(rpc, treasury)();
const raw = account ? readTokenAllowance(account.data) : null;
const allowance = allowanceOf(account, CC_POLICY);
const floor = allowanceFloor(process.env);
console.log(
  JSON.stringify(
    {
      network,
      treasury,
      delegate: raw?.delegate ?? null,
      delegateIsPolicy: raw?.delegate === CC_POLICY,
      allowance: usdcWords(allowance),
      floor: usdcWords(floor),
      underFloor: allowance < floor,
    },
    null,
    2,
  ),
);
console.log(
  allowance < floor
    ? `UNDER FLOOR: ${usdcWords(allowance)} left; Sell is paused for any Card priced above it.`
    : `OK: ${usdcWords(allowance)} left, floor ${usdcWords(floor)}.`,
);
