import { CheckoutRefused, type IssuedSwap } from "../checkout/api";
import type { CheckoutCard, PublicSessionView } from "../checkout/session";
import { walletDeclined } from "../rpcRetry";
import type { CheckoutPorts } from "./ports";
import type { CheckoutState, Offer } from "./session";
import { SALE_DECLINED } from "./words";

export function canChoose(
  session: PublicSessionView | undefined,
): session is PublicSessionView & { card: CheckoutCard } {
  return (
    (session?.state === "revealed" || (session?.state === "kept" && session.destination !== null)) &&
    !session.salePending &&
    !!session.card
  );
}

type TokenTap = {
  active: () => boolean;
  offer: Offer;
  twoApprovals: boolean;
  warned: boolean;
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
      await cache.cancel();
      cache.put(answer.session);
      if (answer.session.salePending !== signature)
        throw new Error("The sale was not submitted. Check your checkout before trying again.");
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
  { offer, warned, change, active }: TokenTap,
): Promise<"sent" | "stop" | "two"> {
  const { server, cache, wallet } = ports;
  if (!wallet) return "stop";
  let issued: IssuedSwap;
  try {
    issued = await server.sellQuote(id, secret);
  } catch (error) {
    if (!(error instanceof CheckoutRefused && error.code === "SALE_SWAP_UNFIT")) throw error;
    change({ twoApprovals: true });
    return "two";
  }
  if (!active()) return "stop";
  const pays = issued.quote.outAmount;
  const shown = (offer.about.amount * issued.quote.inAmount) / offer.buyback;
  if (!warned && pays * 100n < shown * 95n) {
    change({ warned: true, notice: { pays, shown, decimals: offer.about.decimals } });
    return "stop";
  }
  let signed: Uint8Array;
  try {
    signed = await wallet.sign(issued.transaction);
  } catch (error) {
    if (!walletDeclined(error)) throw error;
    change({ notice: SALE_DECLINED });
    return "stop";
  }
  if (!active()) return "stop";
  const sent = await server.sendSale(id, secret, signed);
  await cache.cancel();
  cache.put(sent);
  if (sent.salePending) cache.remember(sent.salePending);
  return "sent";
}
