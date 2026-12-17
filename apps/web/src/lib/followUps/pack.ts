import { describeError } from "../errorWords";
import type { followPurchase, RipStage, ripPack } from "../flow";
import { formatOwedCents } from "../money";
import type { FollowUp } from "./port";

export const PACK_NOT_BOUGHT = "The pack was not bought. What you borrowed is in your wallet.";

export const PACK_UNCONFIRMED =
  "Try again to follow this pack: it checks the payment first and never pays twice. What you borrowed is in your wallet or paid for the pack.";

export type PackExternals = {
  rip: typeof ripPack;
  follow: (purchaseId: string, onStage: (stage: RipStage) => void) => ReturnType<typeof followPurchase>;
  /** The wallet's USDC, read afresh: the page's data cache hands it in. */
  usdc: (player: string) => Promise<bigint>;
  /**
   * The pack's price, stock and offer, read afresh (undefined when no longer listed): the sheet may have shown a saved
   * copy. The purchase server holds the pack on no other offer than the one shown, so a Loan is opened only for that one.
   */
  pack: (code: string) => Promise<{ price: bigint; inStock: boolean; offer: string } | undefined>;
};

/** The pack's buying code, loaded when a pack is first bought: the follow-up table stays light. */
const flow = () => import("../flow");

const DEFAULTS: Omit<PackExternals, "usdc" | "pack"> = {
  rip: async (...args) => (await flow()).ripPack(...args),
  follow: async (purchaseId, onStage) => (await flow()).followPurchase(purchaseId, onStage),
};

/** Stages from which the payment may have been sent. */
const SENT: ReadonlySet<RipStage> = new Set(["confirming", "opening", "pricing"]);

/**
 * Another pack paid with what the Card borrowed: the wallet is checked for the rest of the price before the Deposit,
 * and the pack is bought once the Draw has landed. A try again after a payment that may have been sent follows that
 * purchase, so it never pays twice.
 */
export function pack(over: Partial<PackExternals> = {}): FollowUp<"pack"> {
  const x = { ...DEFAULTS, ...over };
  const { usdc, pack: listed } = over;
  return {
    check: async ({ choice, player }) => {
      const now = listed ? await listed(choice.pack.code) : undefined;
      if (!listed) return { ok: false, message: "We could not read the pack's price. Nothing was borrowed." };
      if (!now) return { ok: false, message: "This pack is no longer offered. Nothing was borrowed." };
      if (!now.inStock)
        return { ok: false, message: "This pack is sold out right now. Nothing was borrowed." };
      if (now.price !== choice.pack.price)
        return { ok: false, message: "This pack's price has changed. Nothing was borrowed." };
      if (now.offer !== choice.pack.offer)
        return { ok: false, message: "This pack's odds or contents have changed. Nothing was borrowed." };
      const topUp = choice.pack.price - choice.principal;
      if (topUp <= 0n) return { ok: true, choice };
      if (!usdc) return { ok: false, message: "We could not read your wallet's USDC. Nothing was borrowed." };
      const held = await usdc(player);
      if (held >= topUp) return { ok: true, choice };
      return {
        ok: false,
        message: `This pack needs ${formatOwedCents(topUp - held)} more in your wallet beside what your Card borrows. Nothing was borrowed.`,
      };
    },
    after: async ({ choice, ref, wallet, progress, carry }) => {
      const onStage = (stage: RipStage) => progress({ step: "place", approving: stage === "paying" });
      let purchaseId: string | undefined;
      let stage: RipStage | undefined;
      try {
        const ripped = carry?.purchaseId
          ? await x.follow(carry.purchaseId, onStage)
          : await x.rip(
              wallet,
              {
                code: choice.pack.code,
                price: Number(choice.pack.price) / 1_000_000,
                offer: choice.pack.offer,
              },
              (s) => {
                stage = s;
                onStage(s);
              },
              { fundedBy: ref, onPurchase: (id) => (purchaseId = id) },
            );
        return { ok: true, placed: { ripped } };
      } catch (e) {
        const { NOT_SENT, NOTHING_PAID, PackStillOpening } = await flow();
        const message = e instanceof Error ? e.message : "";
        const follow =
          e instanceof PackStillOpening
            ? e.purchaseId
            : message === NOTHING_PAID || message === NOT_SENT
              ? undefined
              : (carry?.purchaseId ?? (stage && SENT.has(stage) ? purchaseId : undefined));
        if (follow) {
          return {
            ok: false,
            message: PACK_UNCONFIRMED,
            words: { line: "We could not confirm the pack yet", hint: PACK_UNCONFIRMED },
            again: { purchaseId: follow },
          };
        }
        const hint = `${describeError(e)} ${PACK_NOT_BOUGHT}`;
        return { ok: false, message: hint, words: { line: "The pack was not bought", hint }, again: {} };
      }
    },
    ownMoney: true,
  };
}
