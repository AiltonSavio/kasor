import { shortAddress } from "../accountMenu";
import { type CardChoices, cardChoices } from "../checkout/cardChoices";
import { checkoutError } from "../checkout/offer";
import { tokenSaleOffer } from "../checkout/sellFor";
import type { DepositQuote } from "../checkout/session";
import { soldSale } from "../checkout/soldSale";
import type { TokenPacksReport } from "../tokenPack/token";
import { journeyScreen } from "./journey";
import type { CheckoutPorts } from "./ports";
import { canChoose } from "./run";
import type { CheckoutState } from "./session";
import { saleWords } from "./words";

export const CHECKING_OWNERSHIP = "Checking Card ownership…";
export const WRONG_WALLET = "This checkout is for the wallet ";

export type CardReads = {
  card: string;
  finding: boolean;
  wallet?: string;
  disconnected: boolean;
  owner?: string | null;
  buyback?: bigint;
  worth?: DepositQuote;
  tokenRead?: TokenPacksReport;
  route?: string | null;
  settled: boolean;
  error?: unknown;
};
export function cardView(state: CheckoutState, ports: CheckoutPorts, f: CardReads) {
  const { session } = state;
  const { cache } = ports;
  const { card, buyback, owner, tokenRead, finding } = f;
  const secret = !!cache.secret();
  const deciding = canChoose(session);
  const held = deciding && owner === session.wallet;
  const wrongWallet = session && (session.wallet !== f.wallet || f.disconnected) ? session.wallet : undefined;
  const destination = session?.destination;
  const token = destination != null && tokenRead?.token?.mint === destination ? tokenRead.token : undefined;
  const offer = session
    ? tokenSaleOffer({
        destination: session.destination,
        swapsHere: ports.swapsLive,
        route: token && f.route ? BigInt(f.route) : undefined,
        symbol: token?.symbol,
        image: token?.image,
        worth: f.worth,
      })
    : undefined;
  const chosen = state.pressed ? "token" : cache.choice();
  const journey = journeyScreen({
    session,
    holdsSecret: secret,
    swapsLive: ports.swapsLive,
    cardHeld: held,
    buyback,
    failed: !session && f.error ? checkoutError(f.error) : undefined,
  });
  const choices: CardChoices = finding
    ? { kind: "waiting" }
    : cache.id() && !(session && f.wallet && session.wallet !== f.wallet)
      ? cardChoices(journey, card)
      : { kind: "own" };
  const saleNotice =
    deciding && secret
      ? !owner
        ? CHECKING_OWNERSHIP
        : !held
          ? "This Card is no longer in this wallet. Check its latest transfer before continuing."
          : cache.previous()
            ? "Sale failed. The Card is still in your wallet."
            : undefined
      : undefined;
  const words = saleWords({
    ...state,
    choices,
    offer,
    settled: f.settled,
    finding,
    secret,
    wrongWallet: wrongWallet
      ? `${WRONG_WALLET}${shortAddress(wrongWallet)}. Connect it to go on.`
      : undefined,
    creatorCan: token ? tokenRead?.creatorCan : undefined,
    chosen,
    saleNotice,
  });
  const sold =
    choices.kind === "sold"
      ? soldSale({
          journey,
          chosen,
          token:
            token && destination
              ? {
                  mint: destination,
                  symbol: token.symbol,
                  name: token.name,
                  ...(token.image ? { image: token.image } : {}),
                }
              : undefined,
        })
      : undefined;
  return {
    approval: !state.busy && !state.quote && !state.reviewedSale?.approvalId ? session?.approval : undefined,
    token,
    choices,
    words,
    sold,
    offer,
    held,
    canRecover:
      session &&
      f.wallet &&
      !wrongWallet &&
      !secret &&
      (session.state !== "kept" || session.destination !== null),
  };
}
