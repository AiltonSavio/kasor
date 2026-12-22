import { KASOR_ROOMS_PROGRAM_ADDRESS } from "@kasor/sdk";

export type RoomRpc = (method: string, params: unknown[] | Record<string, unknown>) => Promise<unknown>;

/** Names the rooms program's own refusal from a transaction's logs. */
export function failure(message: string, logs: string[] = []) {
  const stack: string[] = [];
  let name: string | undefined;
  for (const line of logs) {
    const invoke = /^Program (\S+) invoke \[(\d+)\]$/.exec(line);
    if (invoke) {
      if (Number(invoke[2]) !== stack.length + 1) return new Error(message);
      stack.push(invoke[1]);
      continue;
    }
    const end = /^Program (\S+) (success|failed:)/.exec(line);
    if (end) {
      if (stack.pop() !== end[1]) break;
      if (end[1] === KASOR_ROOMS_PROGRAM_ADDRESS && end[2] === "success") name = undefined;
      continue;
    }
    if (stack.at(-1) === KASOR_ROOMS_PROGRAM_ADDRESS) {
      const anchor = /^Program log: AnchorError .*?Error Code: (\w+)\./.exec(line);
      if (anchor) name = anchor[1];
    }
  }
  return Object.assign(new Error(`${message} ${logs.slice(-6).join(" ")}`), {
    name: name ?? "RoomTransactionFailed",
  });
}
export function roomRpc(url: string, fetchFn: typeof fetch = fetch, timeout = 20000): RoomRpc {
  return async (method, params) => {
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(timeout),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) throw Error(`RPC ${method} returned ${res.status}`);
    const json = await res.json();
    if (json.error) throw failure(json.error.message, json.error.data?.logs ?? []);
    if (!("result" in json)) throw Error("Missing RPC result");
    return json.result;
  };
}
