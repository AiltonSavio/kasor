import { DECLARED_LIMITS, type LoanTerms } from "./borrow";
import { readLimits } from "./chain";

/** The Config's Loan amounts as the chain has them now, or the network's declared ones when the Config cannot be read. */
export async function readLoanTerms(): Promise<LoanTerms> {
  try {
    return (await readLimits()).limits;
  } catch {
    return DECLARED_LIMITS;
  }
}
