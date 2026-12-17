import type { QueryClient } from "@tanstack/react-query";
import type { useRip } from "@/components/RipProvider";
import { fromBase64, transactionSignature } from "../chain";
import { checkoutApi } from "../checkout/api";
import { checkoutScene } from "../checkout/look";
import { alreadyReturned, announceOpened, outcomeOf, tellApp, type WindowContext } from "../checkout/tellApp";
import { NETWORK } from "../config";
import { keepRevealPrice } from "../data/cards";
import { checkoutSessionRead, readSessionNow } from "../data/checkout";
import { walletChanged } from "../data/client";
import { packListRead } from "../data/packs";
import { PackChanged, prepareCardSale, ripPack, submitSigned } from "../flow";
import { packOffer } from "../packs";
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
      await readSessionNow(data, checkoutSessionRead(id));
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
    async rip(s, pack, check) {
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
        const offer = { code: pack.code, price: pack.price, offer: packOffer(pack) };
        const signer = {
          ...wallet,
          async signTransaction(transaction: Uint8Array) {
            await check();
            return wallet.signTransaction(transaction);
          },
        };
        const reveal = await ripPack(signer, offer, rip.setStage, {
          onCard: (c) => rip.expect(c),
          checkout: { id: s.id, kind: "app" },
        });
        keepRevealPrice(data, reveal);
        const fresh = await readSessionNow(data, checkoutSessionRead(s.id)).catch(() => undefined);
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
        // The window shows the Pack as it is now, so the Player reviews what she is refused on.
        if (error instanceof PackChanged) void data.invalidateQueries({ queryKey: packListRead().queryKey });
        throw error;
      } finally {
        cache.changed(wallet.address);
      }
    },
  };
}
