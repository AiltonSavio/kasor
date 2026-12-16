import { refusal } from "./refusal";
import type { Loaded } from "./session";
import type { IssueContext, StoredSession } from "./store";

export const changed = refusal(
  409,
  "CONTEXT_CHANGED",
  "This checkout's paid pack, wallet, Card or destination changed. Ask for a new quote.",
);
export const revoked = refusal(403, "APP_REVOKED", "This app is no longer registered.");

export function contextOf({ s, purchase }: Pick<Loaded, "s" | "purchase">): IssueContext {
  return {
    purchaseId: s.purchaseId,
    wallet: s.kind === "public" ? s.wallet : (purchase?.wallet ?? ""),
    card: purchase?.card?.address ?? null,
    destination: s.depositToken,
  };
}
export function differs(s: StoredSession, context: IssueContext) {
  const before = s.issuedSwap?.context;
  return (
    before &&
    (before.wallet !== context.wallet ||
      before.card !== context.card ||
      before.destination !== context.destination ||
      before.purchaseId !== context.purchaseId)
  );
}
