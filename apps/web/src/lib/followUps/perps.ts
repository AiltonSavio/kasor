import { address } from "@solana/kit";
import { PERPS_MIN_COLLATERAL } from "../borrow";
import type { MarketKey } from "../markets";
import { formatUsdc } from "../money";
import { openPerpTrade } from "../perpOpen";
import { fetchPhoenixTraderState, phoenixTradeDeps } from "../phoenixDeps";
import { phoenixRefusal, placePhoenixTrade } from "../phoenixTrade";
import { fetchMarketPrice } from "../trade";
import type { FollowUp } from "./port";

export type PerpsExternals = {
  phoenixState: (wallet: string) => Promise<unknown>;
  /** Places the Phoenix order on mainnet; absent, the order goes through the Player's wallet. */
  place?: Parameters<typeof openPerpTrade>[0]["place"];
  price: (market: MarketKey) => Promise<bigint>;
  now: () => number;
};

const LIVE: PerpsExternals = {
  phoenixState: fetchPhoenixTraderState,
  price: fetchMarketPrice,
  now: Date.now,
};

/** A perps trade opened with what was borrowed: a Phoenix order on mainnet, a practice trade on devnet. */
export function perps(x: Partial<PerpsExternals> = {}): FollowUp<"perps"> {
  const ext = { ...LIVE, ...x };
  return {
    async check({ choice, player, network }) {
      if (choice.principal < PERPS_MIN_COLLATERAL) {
        return {
          ok: false,
          message: `A trade needs at least ${formatUsdc(PERPS_MIN_COLLATERAL)}. Choose a larger amount.`,
        };
      }
      // On mainnet the trade is a real Phoenix order in the Player's main account: a position they already hold in the
      // market would net with the Loan's, so the Loan is refused here, before anything is signed.
      if (network !== "mainnet") return { ok: true, choice };
      let refusal: string | undefined;
      try {
        refusal = phoenixRefusal(await ext.phoenixState(player), choice.market);
      } catch {
        return {
          ok: false,
          message: "We could not reach Phoenix, where the trade is placed. Try again in a moment.",
        };
      }
      return refusal ? { ok: false, message: refusal } : { ok: true, choice };
    },
    async after({ choice, ref, wallet, progress }) {
      progress({ step: "place", approving: false });
      const out = await openPerpTrade({
        wallet: address(wallet.address),
        ref,
        choice: {
          principal: choice.principal,
          market: choice.market,
          side: choice.side,
          leverage: choice.leverage,
        },
        now: ext.now(),
        place:
          ext.place ??
          ((order) =>
            placePhoenixTrade(order, {
              ...phoenixTradeDeps(wallet),
              approving: (asked) => progress({ step: "place", approving: asked }),
            })),
        price: ext.price,
      });
      if ("trade" in out) return { ok: true, placed: { trade: out.trade } };
      return { ok: false, message: out.betFailed, ...(out.retryTrade ? { again: true as const } : {}) };
    },
  };
}
