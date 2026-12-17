import type { QueryClient } from "@tanstack/react-query";
import { definitelyNotLanded, NotSent, sendAndConfirm, transactionSignature } from "../chain";
import { inputPayment } from "../checkout/inputPayment";
import { PREPARE_SLOW, PREPARE_WAIT } from "../checkout/payment";
import { buybackRead, keepRevealPrice } from "../data/cards";
import { checkoutInputRead } from "../data/checkout";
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
  return {
    async live() {
      const reads = [packListRead(), usdcRead(wallet?.address)] as const;
      try {
        const [packs, balance] = await within(
          PREPARE_WAIT.ms,
          Promise.all([
            data.fetchQuery({ ...reads[0], staleTime: 0 }),
            data.fetchQuery({ ...reads[1], staleTime: 0 }),
          ]),
          PREPARE_SLOW,
        );
        return { packs, balance };
      } catch (error) {
        // A request that never answered is dropped, so the next press reads again and does not wait on it.
        if (error instanceof Error && error.message === PREPARE_SLOW)
          for (const read of reads)
            void data.cancelQueries({ queryKey: read.queryKey, fetchStatus: "fetching" });
        throw error;
      }
    },
    retryBalance: () => data.refetchQueries({ queryKey: usdcRead(wallet?.address).queryKey }),
    input: (id) => data.fetchQuery(checkoutInputRead(id)),
    async send(id, signed, height) {
      const payment = inputPayment(id);
      const signature = transactionSignature(signed);
      payment.start({ signature, lastValidBlockHeight: height });
      try {
        const sent = await sendAndConfirm(signed, height);
        payment.finish(signature, true);
        return sent;
      } catch (error) {
        if (error instanceof NotSent || definitelyNotLanded(error)) payment.finish(signature, false);
        throw error;
      } finally {
        void data.invalidateQueries({ queryKey: checkoutInputRead(id).queryKey });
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
