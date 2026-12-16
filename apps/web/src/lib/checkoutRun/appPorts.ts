import type { QueryClient } from "@tanstack/react-query";
import type { useRip } from "@/components/RipProvider";
import type { BulkBuyback } from "../cards";
import { fromBase64, transactionSignature } from "../chain";
import { checkoutApi } from "../checkout/api";
import { checkoutScene } from "../checkout/look";
import { alreadyReturned, announceOpened, outcomeOf, tellApp, type WindowContext } from "../checkout/tellApp";
import { NETWORK } from "../config";
import { buybackRead } from "../data/cards";
import { checkoutSessionRead } from "../data/checkout";
import { walletChanged } from "../data/client";
import { prepareCardSale, ripPack, submitSigned } from "../flow";
import { swapsOn } from "../tokenSwap";
import type { AppWallet } from "../wallet/types";
import type { AppPorts } from "./app";

export function appPorts(
  data: QueryClient,
  id: string | undefined,
  address: string | undefined,
  getWallet: () => AppWallet | undefined,
  ctx: WindowContext,
  select: AppPorts["select"],
  ripper: ReturnType<typeof useRip>,
): AppPorts {
  const connected = () => {
    const w = getWallet();
    return w && w.address === address && w.isCurrent?.() !== false ? w : undefined;
  };
  const requireWallet = () => {
    const w = connected();
    if (!w) throw Error("Connect the original wallet to continue.");
    return w;
  };
  const key = checkoutSessionRead(id).queryKey;
  const cache: AppPorts["cache"] = {
    current: () => data.getQueryData(key),
    watch: (observe) =>
      data.getQueryCache().subscribe((e) => {
        if (
          e.type === "updated" &&
          e.action.type === "success" &&
          e.query === data.getQueryCache().find({ queryKey: key, exact: true })
        )
          observe();
      }),
    put: (s) => data.setQueryData(checkoutSessionRead(s.id).queryKey, s),
    cancel: () => data.cancelQueries({ queryKey: key, exact: true }),
    refresh: async () => {
      await data.cancelQueries({ queryKey: key, exact: true });
      await data.fetchQuery({ ...checkoutSessionRead(id), staleTime: 0, retry: false });
    },
    changed: (address) => void walletChanged(data, address),
  };
  return {
    server: checkoutApi,
    cache,
    swapsLive: swapsOn(NETWORK),
    wallet: address
      ? { address, current: () => !!connected(), sign: (bytes) => requireWallet().signTransaction(bytes) }
      : undefined,
    clock: { now: Date.now },
    select,
    announce: (s) => announceOpened(ctx, s.id, s.returnUrl),
    returned: (s) => alreadyReturned(ctx, s.id),
    leave: (s) => {
      if (ctx.mode === "popup" && window.opener) window.close();
      else if (s) window.location.href = s.returnUrl;
      else window.history.back();
    },
    tell: (s, failed) => tellApp(ctx, outcomeOf(s, failed), s?.returnUrl),
    async report(s, buyback) {
      if (!s.card) throw Error("There is no Card to sell.");
      const { transaction, refund } = await prepareCardSale(requireWallet(), s.card.address, buyback);
      return {
        transaction: fromBase64(transaction),
        refund,
        signature: transactionSignature,
        submit: submitSigned,
      };
    },
    async rip(s, pack) {
      const wallet = requireWallet();
      const look = checkoutScene(s.look, s.app);
      const rip = ripper.begin(pack, {
        walletName: wallet.name,
        stayOnPage: true,
        scene: look.scene,
        ribbon: look.ribbon,
        back: look.back,
        sealImage: look.seal?.image,
        sealName: look.seal?.name,
      });
      try {
        const reveal = await ripPack(wallet, pack, rip.setStage, {
          onCard: (c) => rip.expect(c),
          checkout: { id: s.id, kind: "app" },
        });
        const priced: BulkBuyback = {
          available: true,
          price: reveal.buyback,
          expiresAt: reveal.buybackEndsAt,
        };
        data.setQueryData(buybackRead(reveal.card.address).queryKey, priced);
        const fresh = await data
          .fetchQuery({ ...checkoutSessionRead(s.id), staleTime: 0 })
          .catch(() => undefined);
        if (!fresh || fresh.state === "opened" || fresh.state === "paid")
          cache.put({
            ...s,
            state: "revealed",
            wallet: wallet.address,
            card: {
              address: reveal.card.address,
              name: reveal.card.name,
              imageUrl: reveal.card.imageUrl ?? null,
            },
          });
        rip.deliver(reveal, () => undefined);
      } catch (error) {
        rip.fail();
        throw error;
      } finally {
        cache.changed(wallet.address);
      }
    },
  };
}
