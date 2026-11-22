/** The running prices on the ribbon. Static for now; a live price source replaces `tickerText` and nothing else. */
const STATIC_PRICES = "SOL 69.80 +1.2% · BTC 59,899 -0.4% · ETH 1,689 +0.7% · ";

export function tickerText(): string {
  return STATIC_PRICES.repeat(3);
}
