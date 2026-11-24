import { type Address, getAddressDecoder } from "@solana/kit";

const TOKEN_ACCOUNT_LEN = 165;
const DELEGATE_OPTION_OFFSET = 72;
const DELEGATE_OFFSET = 76;
const DELEGATED_AMOUNT_OFFSET = 121;

/**
 * The delegate of an SPL token account and what it may still spend. `cc_buyback` pays a Settle from Collector Crypt's USDC
 * treasury account as a delegate with an allowance; this is how much of it is left. Null for data that is not a token
 * account.
 */
export function readTokenAllowance(
  data: Uint8Array,
): { delegate: Address | null; delegatedAmount: bigint } | null {
  if (data.length < TOKEN_ACCOUNT_LEN) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const hasDelegate = view.getUint32(DELEGATE_OPTION_OFFSET, true) === 1;
  return {
    delegate: hasDelegate ? getAddressDecoder().decode(data, DELEGATE_OFFSET) : null,
    delegatedAmount: view.getBigUint64(DELEGATED_AMOUNT_OFFSET, true),
  };
}
