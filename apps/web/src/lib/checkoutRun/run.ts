import type { CheckoutCard, PublicSessionView } from "../checkout/session";
import { walletDeclined } from "../rpcRetry";
import { issueExpired, registerSale, saleIssue, submitIssued } from "./lifecycle";
import type { CheckoutPorts } from "./ports";
import type { CheckoutState, Offer } from "./session";
import { PRICE_RENEWED, SALE_DECLINED } from "./words";

export function canChoose(
  session: PublicSessionView | undefined,
): session is PublicSessionView & { card: CheckoutCard } {
  return (
    (session?.state === "revealed" || (session?.state === "kept" && session.destination !== null)) &&
    !session.salePending &&
    !session.swapUnverified &&
    !!session.card
  );
}

type TokenTap = {
  active: () => boolean;
  offer: Offer;
  twoApprovals: boolean;
  reviewedSale: CheckoutState["reviewedSale"];
  change: (next: Partial<CheckoutState>) => void;
};

/** Both Sells recheck the Card. The sale alone must be registered before Collector Crypt receives the bytes. */
export async function submitSale(
  ports: CheckoutPorts,
  session: PublicSessionView & { card: CheckoutCard },
  secret: string,
  buyback: bigint,
  token?: TokenTap,
) {
  const { chain, cache, server } = ports;
  const { id, card, wallet } = session;
  const [fresh, owner] = await Promise.all([cache.read(), chain.owner(card.address, wallet)]);
  if (!canChoose(fresh) || fresh.wallet !== wallet || fresh.card.address !== card.address || owner !== wallet)
    return false;
  if (token && !token.active()) return false;
  if (token && ports.swapsLive && !token.twoApprovals && fresh.destination !== null) {
    const result = await combinedSale(ports, id, secret, token);
    if (!token.active() || result !== "two") return result === "sent";
  }
  let saved = false;
  try {
    await chain.sell(card.address, buyback, async (signature) => {
      const answer = await server.sold(id, signature, secret, token ? "token" : "usdc");
      await registerSale(cache, signature, answer);
      cache.remember(signature);
      saved = true;
    });
  } catch (error) {
    // Once registered only a finalized read can decide the sale, even if the send lost its answer.
    if (!saved) throw error;
  }
  return saved;
}

async function combinedSale(
  ports: CheckoutPorts,
  id: string,
  secret: string,
  { offer, reviewedSale, change, active }: TokenTap,
): Promise<"sent" | "stop" | "two"> {
  const { server, cache, wallet } = ports;
  if (!wallet) return "stop";
  const issued = await saleIssue(() => server.sellQuote(id, secret, reviewedSale?.approvalId));
  if (!issued) {
    change({ twoApprovals: true, reviewedSale: undefined });
    return reviewedSale ? "stop" : "two";
  }
  // Time spent reviewing a lower price counts against the approval.
  const expiry = { clock: ports.clock, expires: ports.clock.now() + issued.quote.validForSecs * 1000 };
  const cancel = () => server.cancelApproval(id, secret, issued.approvalId);
  if (!active()) {
    await cancel().catch(() => undefined);
    return "stop";
  }
  const pays = issued.quote.outAmount;
  const shown = (offer.about.amount * issued.quote.inAmount) / offer.buyback;
  const reviewed = {
    approvalId: issued.approvalId,
    transaction: issued.transaction,
    amount: pays,
    buyback: issued.quote.inAmount,
  };
  if (
    reviewedSale &&
    (reviewedSale.approvalId !== issued.approvalId ||
      reviewedSale.amount !== pays ||
      reviewedSale.buyback !== issued.quote.inAmount ||
      reviewedSale.transaction.length !== issued.transaction.length ||
      reviewedSale.transaction.some((byte, i) => byte !== issued.transaction[i]))
  ) {
    change({ reviewedSale: reviewed, notice: PRICE_RENEWED });
    return "stop";
  }
  if (!reviewedSale && pays * 100n < shown * 95n) {
    change({ reviewedSale: reviewed, notice: { pays, shown, decimals: offer.about.decimals } });
    return "stop";
  }
  let sent: PublicSessionView | undefined;
  try {
    sent = await submitIssued(
      wallet,
      issued.transaction,
      expiry,
      active,
      (signed) => server.sendSale(id, secret, signed, issued.approvalId),
      cancel,
    );
  } catch (error) {
    change({ reviewedSale: issueExpired(error) ? { ...reviewed, approvalId: undefined } : undefined });
    if (!walletDeclined(error)) throw error;
    change({ notice: SALE_DECLINED });
    return "stop";
  }
  if (!sent) return "stop";
  await cache.cancel();
  cache.put(sent);
  if (sent.salePending) cache.remember(sent.salePending);
  return "sent";
}
