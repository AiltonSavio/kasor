/** The market's price moved past the smallest payout the Player was shown: the bet must be chosen again. */
export class PayoutChanged extends Error {
  constructor() {
    super("The payout changed. Choose the market again.");
    this.name = "PayoutChanged";
  }
}
