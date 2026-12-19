import type { QueryClient } from "@tanstack/react-query";
import { definitelyNotLanded, NotSent, sendAndConfirm, transactionSignature } from "../chain";
import { inputPayment } from "../checkout/inputPayment";
import { buybackRead, keepRevealPrice } from "../data/cards";
import { checkoutInputRead } from "../data/checkout";
import { packListRead } from "../data/packs";
import { usdcRead } from "../data/wallet";
import { priced, ripPack } from "../flow";
import { keepRipped } from "../keepRipped";
import type { AppWallet } from "../wallet/types";
import type { ShelfPorts } from "./shelf";

export function paymentPorts(
  data: QueryClient,
  wallet: AppWallet | undefined,
): Pick<ShelfPorts, "live" | "input" | "send" | "retryBalance" | "rip" | "price" | "save"> {
  return {
    async live() {
      const [packs, balance] = await Promise.all([
        data.fetchQuery({ ...packListRead(), staleTime: 0 }),
        data.fetchQuery({ ...usdcRead(wallet?.address), staleTime: 0 }),
      ]);
      return { packs, balance };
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
    async rip(pack, checkout, tear, check, compose) {
      if (!wallet) throw new NotSent("Checkout unavailable");
      return ripPack(
        {
          ...wallet,
          async signTransaction(transaction) {
            await check();
            return wallet.signTransaction(transaction);
          },
        },
        pack,
        tear.setStage,
        { onCard: tear.expect, checkout, compose },
      );
    },
    price: (address) => data.fetchQuery(buybackRead(address)),
    save(reveal, address) {
      if (reveal.purchaseId && priced(reveal)) keepRevealPrice(data, reveal);
      keepRipped(reveal, address);
    },
  };
}
