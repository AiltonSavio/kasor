type Store = Pick<Storage, "getItem" | "setItem">;

const key = (wallet: string) => `kasor:share-waiting:${wallet}`;

export function rememberShare(store: Store, wallet: string, amount: bigint): void {
  try {
    store.setItem(key(wallet), amount > 0n ? "1" : "0");
  } catch {}
}

export function expectShare(store: Store, wallet: string | undefined): boolean {
  if (!wallet) return false;
  try {
    return store.getItem(key(wallet)) === "1";
  } catch {
    return false;
  }
}
