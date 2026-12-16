// Read-only: prints how much Collector Crypt's buyback can still pay a sale, and the level under which Kasor's server
// alerts once a day. Sell is paused for any Card priced above what is left. Nothing is signed or sent.
//   [NETWORK=mainnet|devnet] [MAINNET_RPC_URL=<url>] [SALE_ALLOWANCE_ALERT_USDC=<whole USDC>] pnpm exec tsx scripts/check-sale-allowance.ts
import { readTokenAllowance } from "@kasor/service";
import { NETWORKS } from "../src/lib/config";
import { CC_POLICY } from "../src/lib/saleSwap";
import { jsonRpc } from "../src/server/purchases/clients";
import {
  alertBelow,
  allowanceOf,
  BUYBACK_ACCOUNT,
  buybackAccountReader,
  usdcWords,
} from "../src/server/saleAllowance";

const network = process.env.NETWORK === "devnet" ? "devnet" : "mainnet";
const rpc = jsonRpc(
  network === "mainnet"
    ? (process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com")
    : (process.env.DEVNET_RPC_URL ?? NETWORKS.devnet.rpc),
);

const account = BUYBACK_ACCOUNT[network];
const read = await buybackAccountReader(rpc, account)();
const delegate = read ? (readTokenAllowance(read.data)?.delegate ?? null) : null;
const allowance = allowanceOf(read, CC_POLICY);
const below = alertBelow(process.env);
console.log(
  JSON.stringify(
    {
      network,
      account,
      delegate,
      delegateIsPolicy: delegate === CC_POLICY,
      allowance: usdcWords(allowance),
      alertBelow: usdcWords(below),
      alerting: allowance < below,
    },
    null,
    2,
  ),
);
console.log(
  allowance < below
    ? `LOW: ${usdcWords(allowance)} left, under ${usdcWords(below)}. Sell is paused for any Card priced above what is left.`
    : `OK: ${usdcWords(allowance)} left, alert under ${usdcWords(below)}.`,
);
