/** A checkout refusal: its HTTP status, a code an app's code can branch on, and words a person can read. */
export type Refusal = { status: number; code: string; error: string };

export const refusal = (status: number, code: string, error: string): Refusal => ({ status, code, error });

export const CHECKOUT_OFF = refusal(503, "CHECKOUT_OFF", "The pack checkout is off on this server.");

/** The wallet signed something other than what it was handed, so a fresh quote would be refused the same way. */
export const changedByWallet = (kind: "sale" | "swap") =>
  refusal(
    400,
    "WALLET_CHANGED",
    kind === "sale"
      ? "Your wallet changed this sale before signing it, so Kasor did not send it. Nothing was sold."
      : "Your wallet changed this swap before signing it, so Kasor did not send it. No swap was made.",
  );
