// Whether a share was waiting for this wallet the last time the main page read it, so the page keeps the banner's place while it
// reads again and Rip does not move when the banner arrives.

type Store = Pick<Storage, "getItem" | "setItem">;

const key = (wallet: string) => `card-margin:share-waiting:${wallet}`;

export function rememberShare(store: Store, wallet: string, amount: bigint): void {
  try {
    store.setItem(key(wallet), amount > 0n ? "1" : "0");
  } catch {
    // storage blocked: the next load reserves nothing
  }
}

export function expectShare(store: Store, wallet: string | undefined): boolean {
  if (!wallet) return false;
  try {
    return store.getItem(key(wallet)) === "1";
  } catch {
    return false;
  }
}
