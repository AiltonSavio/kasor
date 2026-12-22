import { fetchConfig, findConfigPda } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { fromBase64 } from "@/lib/base64";
import { rpc as chainRpc } from "@/lib/chain";
import { vaultApi } from "../vaultApi";
import { cardQuote } from "./battleValue";
import { type RoomRpc, roomAccounts } from "./chain";

/** The program, mint and policy the Vault's Quotes are checked against. */
export async function quotePolicy(rpc: RoomRpc) {
  const [config] = await findConfigPda();
  const { ccProgram, ccPolicy, usdcMint } = (await fetchConfig(chainRpc, config)).data;
  const [policy] = await roomAccounts(rpc, [ccPolicy]);
  const policyData = policy?.owner === ccProgram ? fromBase64(policy.data[0]) : null;
  return { ccProgram, usdcMint, policyData };
}
/** The Vault's Quote for a Card, for the address that holds it. */
export async function askQuote(holder: Address, card: Address) {
  const res = await vaultApi()("/api/buyback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ playerAddress: holder, nftAddress: card, sellerProgram: "kasor" }),
    signal: AbortSignal.timeout(9_000),
  });
  const { quote } = (await res.json().catch(() => ({}))) as { quote?: unknown };
  return { quote, status: res.status };
}
/** The Vault's signed price for a Battle's Card, checked as the rooms program checks it. */
export async function battleQuote(
  rpc: RoomRpc,
  { card, holder, memo }: { card: Address; holder: Address; memo: string },
) {
  const [policy, { quote }] = await Promise.all([quotePolicy(rpc), askQuote(holder, card)]);
  return cardQuote({ quote, card, holder, memo, policy });
}
