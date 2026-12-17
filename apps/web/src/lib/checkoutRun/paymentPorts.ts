import type { FetchQueryOptions, QueryClient, QueryKey } from "@tanstack/react-query";
import { definitelyNotLanded, NotSent, sendAndConfirm, transactionSignature } from "../chain";
import { inputPayment, walletSwap } from "../checkout/inputPayment";
import { PREPARE_SLOW, PREPARE_WAIT } from "../checkout/payment";
import { buybackRead, keepRevealPrice } from "../data/cards";
import { checkoutInputRead, walletSwapRead } from "../data/checkout";
import { packListRead } from "../data/packs";
import { usdcRead } from "../data/wallet";
import { PackChanged, ripPack } from "../flow";
import { keepRipped } from "../keepRipped";
import { packOffer } from "../packs";
import type { AppWallet } from "../wallet/types";
import { within } from "../within";
import { guarded } from "./ripAttempt";
import type { ShelfPorts } from "./shelf";

export function paymentPorts(
  data: QueryClient,
  wallet: AppWallet | undefined,
): Pick<ShelfPorts, "live" | "input" | "send" | "retryBalance" | "rip" | "price" | "save"> {
  /** A read that ends: one that never answers is dropped after the wait, so the next press reads again. */
  const bounded = async <T>(work: Promise<T>, queryKey: QueryKey): Promise<T> => {
    try {
      return await within(PREPARE_WAIT.ms, work, PREPARE_SLOW);
    } catch (error) {
      if (error instanceof Error && error.message === PREPARE_SLOW)
        void data.cancelQueries({ queryKey, fetchStatus: "fetching" });
      throw error;
    }
  };
  const fresh = <T, K extends QueryKey>(read: FetchQueryOptions<T, Error, T, K>) =>
    bounded(data.fetchQuery(read), read.queryKey);
  return {
    async live() {
      const [packs, balance] = await Promise.all([
        fresh({ ...packListRead(), staleTime: 0 }),
        fresh({ ...usdcRead(wallet?.address), staleTime: 0 }),
      ]);
      return { packs, balance };
    },
    retryBalance: () =>
      bounded(
        data.refetchQueries({ queryKey: usdcRead(wallet?.address).queryKey }),
        usdcRead(wallet?.address).queryKey,
      ),
    async input(id) {
      const own = await fresh(checkoutInputRead(id));
      if (own === "pending" || !wallet) return own;
      // A swap this wallet sent from another tab or checkout may still land: no other is offered meanwhile.
      return (await fresh(walletSwapRead(wallet.address))) ? "pending" : own;
    },
    async send(id, signed, height) {
      if (!wallet) throw new NotSent("Checkout unavailable");
      const payment = inputPayment(id);
      const sentBy = walletSwap(wallet.address);
      const signature = transactionSignature(signed);
      payment.start({ signature, lastValidBlockHeight: height });
      sentBy.start({ signature, lastValidBlockHeight: height });
      try {
        const sent = await sendAndConfirm(signed, height);
        payment.finish(signature, true);
        sentBy.finish(signature);
        return sent;
      } catch (error) {
        if (error instanceof NotSent || definitelyNotLanded(error)) {
          payment.finish(signature, false);
          sentBy.finish(signature);
        }
        throw error;
      } finally {
        void data.invalidateQueries({ queryKey: checkoutInputRead(id).queryKey });
        void data.invalidateQueries({ queryKey: walletSwapRead(wallet.address).queryKey });
      }
    },
    async rip(pack, checkout, tear, guard) {
      if (!wallet) throw new NotSent("Checkout unavailable");
      try {
        return await ripPack(
          guarded(wallet, guard),
          { code: pack.code, price: pack.price, offer: packOffer(pack) },
          tear.setStage,
          { onCard: tear.expect, checkout },
        );
      } catch (error) {
        // The page shows the Pack as it is now, so the buyer reviews what she is refused on.
        if (error instanceof PackChanged) void data.invalidateQueries({ queryKey: packListRead().queryKey });
        throw error;
      }
    },
    price: (address) => data.fetchQuery(buybackRead(address)),
    save(reveal, address) {
      if (reveal.purchaseId) {
        keepRevealPrice(data, reveal);
      }
      keepRipped(reveal, address);
    },
  };
}
