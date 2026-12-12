/**
 * The secret of each token checkout this device opened (ADR 0016). The server keeps only its hash; without it no sale,
 * Keep or swap of that checkout is taken, so another device that finds the checkout by its wallet can only look.
 * Held in this tab as well, so a browser that refuses storage still runs the checkout to its end here.
 */
const inTab = new Map<string, string>();
const keyOf = (id: string) => `kasor:checkout-secret:${id}`;

export const checkoutSecrets = {
  keep(id: string, secret: string) {
    inTab.set(id, secret);
    try {
      localStorage.setItem(keyOf(id), secret);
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
