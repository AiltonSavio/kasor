import { type Address, address, getTransactionDecoder } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { rpcCall } from "./site";

/** What the chain says a transaction would do, without a signature: nothing was sent. */
export type Simulated = {
  bytes: number;
  signers: number;
  feePayer: string;
  error: unknown;
  logs: string[];
  units: number | undefined;
  /** By how much each watched account's token amount (or, for the wallet itself, its SOL) would change. */
  change: Record<string, bigint>;
  /** The owner each watched account would have afterwards (a Card's is its holder). */
  after: Record<string, { amount: bigint; data: Uint8Array } | null>;
};

type Account = { lamports: number; data: [string, string] } | null;
const bytesOf = (account: Account) => Uint8Array.from(Buffer.from(account?.data[0] ?? "", "base64"));
/** A token account's amount; anything else counts as holding none. */
const amountOf = (data: Uint8Array) => (data.length >= 72 ? Buffer.from(data).readBigUInt64LE(64) : 0n);

export class WatchOnly extends Error {
  /** A wallet's own code for "the user rejected the request": the page treats this wallet as one that declined. */
  readonly code = 4001;
  constructor() {
    super("User rejected the request.");
    this.name = "WatchOnly";
  }
}

/**
 * A wallet that holds no key. Asked to sign, it runs the transaction on the chain unsigned (`simulateTransaction` with
 * `sigVerify: false` and a fresh blockhash), keeps what the chain answered, and declines: so the page's own code can be
 * walked to the signature and stops there as it does when a buyer says no in the wallet.
 */
export function watchWallet(
  base: string,
  owner: string,
  watch: { mints?: string[]; accounts?: string[] } = {},
) {
  const seen: Simulated[] = [];
  const watched = async () => {
    const mints = await rpcCall<{ value: ({ owner: string } | null)[] }>(base, "getMultipleAccounts", [
      watch.mints ?? [],
      { encoding: "base64", dataSlice: { offset: 0, length: 0 } },
    ]);
    const tokens = await Promise.all(
      (watch.mints ?? []).map(async (mint, i) => {
        const program = mints.value[i]?.owner ?? TOKEN_PROGRAM_ADDRESS;
        const [account] = await findAssociatedTokenPda({
          owner: address(owner),
          mint: address(mint),
          tokenProgram: address(program),
        });
        return [mint, account] as const;
      }),
    );
    return [["sol", owner] as const, ...tokens, ...(watch.accounts ?? []).map((a) => [a, a] as const)];
  };
  async function simulate(transaction: Uint8Array): Promise<Simulated> {
    const accounts = await watched();
    const addresses = accounts.map(([, account]) => account);
    const decoded = getTransactionDecoder().decode(transaction);
    const [before, run] = await Promise.all([
      rpcCall<{ value: Account[] }>(base, "getMultipleAccounts", [
        addresses,
        { encoding: "base64", commitment: "confirmed" },
      ]),
      rpcCall<{
        value: { err: unknown; logs?: string[] | null; unitsConsumed?: number; accounts?: Account[] };
      }>(base, "simulateTransaction", [
        Buffer.from(transaction).toString("base64"),
        {
          encoding: "base64",
          sigVerify: false,
          replaceRecentBlockhash: true,
          commitment: "confirmed",
          accounts: { encoding: "base64", addresses },
        },
      ]),
    ]);
    const change: Simulated["change"] = {};
    const after: Simulated["after"] = {};
    accounts.forEach(([name], i) => {
      const was = before.value[i] ?? null;
      const now = run.value.err ? was : (run.value.accounts?.[i] ?? null);
      const data = bytesOf(now);
      after[name] = now ? { amount: amountOf(data), data } : null;
      change[name] =
        name === "sol"
          ? BigInt(now?.lamports ?? 0) - BigInt(was?.lamports ?? 0)
          : amountOf(data) - amountOf(bytesOf(was));
    });
    const result: Simulated = {
      bytes: transaction.length,
      signers: Object.keys(decoded.signatures).length,
      feePayer: Object.keys(decoded.signatures)[0] ?? "",
      error: run.value.err,
      logs: run.value.logs ?? [],
      units: run.value.unitsConsumed,
      change,
      after,
    };
    seen.push(result);
    return result;
  }
  return {
    name: "Watch only",
    address: owner as Address,
    isCurrent: () => true,
    async signTransaction(transaction: Uint8Array): Promise<Uint8Array> {
      await simulate(transaction);
      throw new WatchOnly();
    },
    simulate,
    /** The transactions this wallet was asked to sign since the last call, each as the chain would run it. */
    asked() {
      return seen.splice(0);
    },
  };
}
export type WatchWallet = ReturnType<typeof watchWallet>;
