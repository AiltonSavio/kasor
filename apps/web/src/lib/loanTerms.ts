import { DECLARED_LIMITS, type LoanTerms } from "./borrow";
import { readLimits } from "./chain";

export async function readLoanTerms(): Promise<LoanTerms> {
  try {
    return (await readLimits()).limits;
  } catch {
    return DECLARED_LIMITS;
  }
}
