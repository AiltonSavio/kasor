/** A checkout refusal: its HTTP status, a code an app's code can branch on, and words a person can read. */
export type Refusal = { status: number; code: string; error: string };

export const refusal = (status: number, code: string, error: string): Refusal => ({ status, code, error });

export const CHECKOUT_OFF = refusal(503, "CHECKOUT_OFF", "The pack checkout is off on this server.");
