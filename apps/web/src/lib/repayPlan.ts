export function repayPlan(input: {
  owed: bigint;
  balance: bigint | undefined;
  swaps: boolean;
}): "usdc" | "token" {
  return input.swaps && input.balance !== undefined && input.balance < input.owed ? "token" : "usdc";
}
