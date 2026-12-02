/**
 * What the Repay button does: "usdc", the Repay as it always was (it reads the balance again and says what is missing), or
 * "token": the wallet is short of the debt on mainnet, so the sheet offers to pay the rest with a token it holds (ticket 113).
 */
export function repayPlan(input: {
  owed: bigint;
  balance: bigint | undefined;
  swaps: boolean;
}): "usdc" | "token" {
  return input.swaps && input.balance !== undefined && input.balance < input.owed ? "token" : "usdc";
}
