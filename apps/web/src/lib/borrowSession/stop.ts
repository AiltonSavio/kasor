/** Why a run stopped before its follow-up: each is a value the session shows, never a throw to the screen. */
export type StopWhy =
  | "refused"
  | "cannot-borrow"
  | "new-terms"
  | "price-spent"
  | "seat-gone"
  | "bet-moved"
  | "already-borrowed"
  | "cancelled"
  | "failed";

export class BorrowStop extends Error {
  constructor(
    readonly why: StopWhy,
    message: string,
    readonly freshPriceAt?: number,
  ) {
    super(message);
    this.name = "BorrowStop";
  }
}
