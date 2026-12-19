import { lookupTableEntries } from "@/lib/lookupTable";
import { type VaultApi, vaultApi } from "../vaultApi";
import type { Block, ProofRpc } from "./expiryProof";
import type { CcAnswer, ChainStatus, PurchaseDeps } from "./service";

const TIMEOUT_MS = 20_000;

function retryAfterMs(headers: Headers): number | undefined {
  const seconds = Number(headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

export function collectorCrypt(vault: VaultApi = vaultApi()): PurchaseDeps["cc"] {
  async function post(endpoint: string, payload: unknown): Promise<CcAnswer> {
    const res = await vault(`/api/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let body: unknown = {};
    try {
      body = JSON.parse(text);
    } catch {
      body = { error: text.slice(0, 200) };
    }
    return { status: res.status, body, retryAfterMs: retryAfterMs(res.headers) };
  }
  return {
    generatePack: (playerAddress, packType) =>
      post("generatePack", { playerAddress, packType, turbo: false }),
    submit: (signedTransaction) => post("submitTransaction", { signedTransaction }),
    openPack: (memo) => post("openPack", { memo }),
    async packStatus(memo) {
      const res = await vault(`/api/pack/status?memo=${encodeURIComponent(memo)}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
  };
}

/** Collector Crypt's public record of a Card on its marketplace API (`marketApi`), which holds its graded population. */
export function cardRecord(marketApi: string, fetchFn: typeof fetch = fetch) {
  return async (card: string, shutdown?: AbortSignal): Promise<CcAnswer> => {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetchFn(`${marketApi}/cards/publicNft/${encodeURIComponent(card)}`, {
      cache: "no-store",
      signal: shutdown ? AbortSignal.any([timeout, shutdown]) : timeout,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
}

type RpcError = { code: number; message: string };

export function jsonRpc(url: string, fetchFn: typeof fetch = fetch) {
  return async function call<T>(
    method: string,
    params: unknown[] | Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      signal: signal ?? AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`RPC answered ${res.status} to ${method}`);
    const json = (await res.json()) as { result?: T; error?: RpcError };
    if (json.error)
      throw Object.assign(new Error(`RPC ${method}: ${json.error.message}`), { rpcCode: json.error.code });
    return json.result as T;
  };
}

/** Codes an RPC answers for a slot with no block: skipped, or not kept. The proof treats both as "no block here". */
const NO_BLOCK = new Set([-32004, -32007, -32009, -32001]);

export function proofRpc(name: string, url: string, fetchFn: typeof fetch = fetch): ProofRpc {
  const call = jsonRpc(url, fetchFn);
  return {
    host: name,
    genesisHash: () => call<string>("getGenesisHash", []),
    async transactionOutcome(signature) {
      const r = await call<{ meta: { err: unknown } | null } | null>("getTransaction", [
        signature,
        { encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 0 },
      ]);
      // only an answer that states the outcome: a meta without `err` says nothing either way
      return r?.meta && "err" in r.meta ? { err: r.meta.err !== null } : undefined;
    },
    finalizedSlot: () => call<number>("getSlot", [{ commitment: "finalized" }]),
    blocks: (from, to) => call<number[]>("getBlocks", [from, to, { commitment: "finalized" }]),
    async block(slot, withSignatures, commitment) {
      try {
        const b = await call<Omit<Block, "slot"> | null>("getBlock", [
          slot,
          {
            commitment,
            transactionDetails: withSignatures ? "signatures" : "none",
            rewards: false,
            maxSupportedTransactionVersion: 0,
          },
        ]);
        return b ? { ...b, slot } : undefined;
      } catch (error) {
        if (NO_BLOCK.has((error as { rpcCode?: number }).rpcCode ?? 0)) return undefined;
        throw error;
      }
    },
  };
}

export function solanaChain(
  url: string,
  proofs: ProofRpc[],
  fetchFn: typeof fetch = fetch,
): PurchaseDeps["chain"] & { genesisHash(): Promise<string> } {
  const call = jsonRpc(url, fetchFn);
  return {
    genesisHash: () => call<string>("getGenesisHash", []),
    async blockhashValid(blockhash) {
      const r = await call<{ context: { slot: number }; value: boolean }>("isBlockhashValid", [
        blockhash,
        { commitment: "confirmed" },
      ]);
      return { valid: r.value, slot: r.context.slot };
    },
    async lookupTables(addresses) {
      const r = await call<{ value: ({ owner: string; data: [string, string] } | null)[] }>(
        "getMultipleAccounts",
        [addresses, { commitment: "finalized", encoding: "base64" }],
      );
      const out: Record<string, string[]> = {};
      addresses.forEach((table, i) => {
        try {
          out[table] = lookupTableEntries(r.value[i] ?? null);
        } catch {
          // Not a lookup table: the transaction cannot load from it, and its payment is not read through it.
        }
      });
      return out;
    },
    async statuses(signatures) {
      const r = await call<{
        context: { slot: number };
        value: ({ confirmationStatus: ChainStatus["status"] | null; err: unknown; slot: number } | null)[];
      }>("getSignatureStatuses", [signatures, { searchTransactionHistory: true }]);
      return {
        contextSlot: r.context.slot,
        values: r.value.map((v) =>
          v?.confirmationStatus ? { status: v.confirmationStatus, err: v.err !== null, slot: v.slot } : null,
        ),
      };
    },
    async send(signedTransaction) {
      await call<string>("sendTransaction", [
        signedTransaction,
        { encoding: "base64", skipPreflight: true, maxRetries: 3 },
      ]);
    },
    transaction: (signature, commitment) =>
      call<unknown>("getTransaction", [
        signature,
        { encoding: "jsonParsed", commitment, maxSupportedTransactionVersion: 0 },
      ]),
    async rawTransaction(signature) {
      const r = await call<{
        slot: number;
        blockTime: number | null;
        meta: { err: unknown; loadedAddresses?: { writable: string[]; readonly: string[] } } | null;
        transaction: [string, string];
      } | null>("getTransaction", [
        signature,
        { encoding: "base64", commitment: "finalized", maxSupportedTransactionVersion: 0 },
      ]);
      if (!r?.meta || !("err" in r.meta)) return null;
      return {
        transaction: r.transaction[0],
        slot: r.slot,
        blockTime: r.blockTime ?? 0,
        err: r.meta.err !== null,
        ...(r.meta.loadedAddresses && { loaded: r.meta.loadedAddresses }),
      };
    },
    proofRpcs: () => proofs,
    proofRpcFor: (rpcUrl) => proofRpc("operator", rpcUrl, fetchFn),
  };
}
