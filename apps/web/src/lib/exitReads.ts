import {
  type CardStandard,
  type ExitChain,
  exitCardAddress,
  findConfigPda,
  type LookupTables,
} from "@kasor/sdk";
import type { Address } from "@solana/kit";

/** How long a warm-up's reads are used. A stale one only costs a refused transaction: the program checks every account. */
export const KEEP_EXIT_READS_MS = 120_000;

type Account = Awaited<ReturnType<ExitChain["getAccount"]>>;
type Kept<T> = { read: Promise<T>; until: number };

export type ExitReads = {
  /** Answers from a warm-up's reads while they are fresh; the Loan, the blockhash and the rest come from the network. */
  chain: ExitChain;
  /**
   * Reads what does not change while a Loan is open (the Config, the Card's account, our lookup table for its standard),
   * so a Core Reclaim built next reads only the Loan and the blockhash. A read that fails or finds nothing is not kept.
   */
  warm(card: Address, standard: CardStandard): Promise<void>;
  /** Drops every kept read: the next Exit reads everything from the network. */
  forget(): void;
};

export function rememberExitReads(
  network: ExitChain,
  { now = Date.now, keepMs = KEEP_EXIT_READS_MS }: { now?: () => number; keepMs?: number } = {},
): ExitReads {
  const accounts = new Map<Address, Kept<Account>>();
  const tables = new Map<CardStandard, Kept<LookupTables | null>>();

  const fresh = <K, T>(kept: Map<K, Kept<T>>, key: K): Promise<T> | undefined => {
    const entry = kept.get(key);
    return entry && now() < entry.until ? entry.read : undefined;
  };
  const keep = <K, T>(kept: Map<K, Kept<T>>, key: K, read: () => Promise<T>): Promise<void> => {
    let entry = kept.get(key);
    if (!entry || now() >= entry.until) {
      const added = { read: read(), until: now() + keepMs };
      const drop = () => {
        if (kept.get(key) === added) kept.delete(key);
      };
      added.read.then((value) => value ?? drop(), drop);
      kept.set(key, added);
      entry = added;
    }
    return entry.read.then(
      () => undefined,
      () => undefined,
    );
  };
  /** A kept read, or the network's when there is none or it failed or found nothing. */
  const keptOr = <T>(kept: Promise<T | null> | undefined, read: () => Promise<T | null>) =>
    kept ? kept.then((value) => value ?? read(), read) : read();

  return {
    chain: {
      ...network,
      getAccount: (address) => keptOr(fresh(accounts, address), () => network.getAccount(address)),
      lookupTableFor: (standard) => keptOr(fresh(tables, standard), () => network.lookupTableFor(standard)),
    },
    async warm(card, standard) {
      const [[config], cardAccount] = await Promise.all([findConfigPda(), exitCardAddress(card, standard)]);
      await Promise.all([
        keep(accounts, config, () => network.getAccount(config)),
        keep(accounts, cardAccount, () => network.getAccount(cardAccount)),
        keep(tables, standard, () => network.lookupTableFor(standard)),
      ]);
    },
    forget() {
      accounts.clear();
      tables.clear();
    },
  };
}
