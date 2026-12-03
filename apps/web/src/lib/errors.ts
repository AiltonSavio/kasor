import { TransactionExpired } from "./chain";

export function sendAndConfirmFailure(error: unknown): string | undefined {
  return error instanceof TransactionExpired ? error.message : undefined;
}
