import { TransactionExpired } from "./chain";

/** The plain sentence for an expired transaction; undefined for any other error. */
export function sendAndConfirmFailure(error: unknown): string | undefined {
  return error instanceof TransactionExpired ? error.message : undefined;
}
