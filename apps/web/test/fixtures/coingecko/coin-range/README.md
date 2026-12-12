# Recorded CoinGecko answers for Pack or Pump's coin range

Recorded 2026-12-11 about 16:00 UTC on the Demo plan (`api.coingecko.com/api/v3`), unedited unless named here.

- `trending-pools.json`: `/onchain/networks/solana/trending_pools?include=base_token&page=1` (20 pools; Punch twice).
- `token-<coin>.json`: `/onchain/networks/solana/tokens/<mint>?include=top_pools`.
- `hours-<coin>.json`: `/onchain/networks/solana/pools/<deepest pool>/ohlcv/hour?aggregate=1&limit=720&currency=usd&token=<mint>`.
  Punch's deepest pool opened in February (30 days of hours), ETCHY's on 2026-11-20 (about 21 days), TWO's on 2026-12-09 (about two days).
- `token-{poppy,penguin,funny,cot}.json` and `hours-{poppy,penguin,funny,cot}.json`: the same two reads for the other
  trending coins old enough to measure, recorded at 19:11 UTC with `limit=721`; at the trending answer's 16:05 their
  later hours are not closed yet and are left out.
- `token-unknown.json`: the 404 for an address CoinGecko holds no token for.
- `token-no-pool.json`: `token-punch.json` with its `top_pools` emptied and no `included` pools (no live coin answers like this to record).
