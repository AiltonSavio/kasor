import type { Rpc } from "@/server/tokenVerdicts";
import type { Recording } from "../../scripts/record-control-fixtures";

/** Answers each read from the recording by address; the signing wallet has no account. Any other read fails. */
export function replay(record: Recording, wallet: string): Rpc & { reads: string[][] } {
  const reads: string[][] = [];
  const rpc = async (method: string, params: unknown[]) => {
    if (method !== "getMultipleAccounts") throw Error(`unexpected ${method}`);
    const asked = params[0] as string[];
    reads.push(asked);
    return {
      context: { slot: record.slot },
      value: asked.map((key) => {
        const at = record.addresses.indexOf(key);
        if (at >= 0) return record.accounts[at];
        if (key === wallet) return null;
        throw Error(`read ${key}, which the recording does not hold`);
      }),
    };
  };
  return Object.assign(rpc, { reads });
}
