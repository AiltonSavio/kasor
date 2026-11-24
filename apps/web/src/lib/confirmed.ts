/**
 * Anything that moves the Player's USDC (a Repay, a Sell, Give up, Collect, a borrow, the drip) announces here once its
 * transaction has confirmed, and every screen that shows the balance reads it again. The announcing is done where
 * transactions are confirmed, so no screen has to remember to ask for a refresh.
 */
type Listener = () => void;
const listeners = new Set<Listener>();

/** Calls `listener` after every confirmed transaction; returns the function that stops it. */
export function onConfirmed(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Tells every listener that a transaction confirmed; one listener failing does not stop the others. */
export function announceConfirmed(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // a screen that cannot refresh must not break the one that sent the transaction
    }
  }
}
