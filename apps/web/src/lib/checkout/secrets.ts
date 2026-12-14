/**
 * The secret of each token checkout this device opened (ADR 0016). The server keeps only its hash; without it no sale,
 * Keep or swap of that checkout is taken, so another device that finds the checkout by its wallet can only look.
 * Held in this tab as well, so a browser that refuses storage still runs the checkout to its end here.
 */
export const checkoutSecrets = deviceValues("checkout-secret");

/** A failed sale leaves no pending server signature. Remember the last one only to explain that outcome. */
export const checkoutSaleAttempts = deviceValues("checkout-sale");

/** Which Sell this device pressed on a checkout ("token" or "usdc"): its receipt says what she asked for. */
export const checkoutSellFor = deviceValues("checkout-sell-for");

function deviceValues(prefix: string) {
  const inTab = new Map<string, string>();
  const keyOf = (id: string) => `kasor:${prefix}:${id}`;

  return {
    keep(id: string, value: string) {
      inTab.set(id, value);
      try {
        localStorage.setItem(keyOf(id), value);
      } catch {}
    },
    of(id: string): string | undefined {
      try {
        return inTab.get(id) ?? localStorage.getItem(keyOf(id)) ?? undefined;
      } catch {
        return inTab.get(id);
      }
    },
    forget(id: string) {
      inTab.delete(id);
      try {
        localStorage.removeItem(keyOf(id));
      } catch {}
    },
  };
}
