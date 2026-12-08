# Kasor service

Two parts and no database. The Loans on chain are the state.

- **Attestor.** `attestDraw(request, deps)` checks a Draw and returns the Draw transaction signed by the Attestor and waiting for the Player. Its key signs nothing else, never pays a fee, and signs only the transaction it built. It refuses a Core or compressed Card while Collector Crypt's whole Core collection is frozen, or its collection cannot be read (`card-encumbered`): the Card's own account or leaf does not show that freeze, and MPL Core and Bubblegum then move no Card of it. It is a library function (the web app's server imports it) and also a small HTTP service for local use.
- **Settle Bot.** A long-running process that settles each drawn Loan after its Deadline, from its own key. It also tracks each compressed Card's Loan never drawn, looks at it every hour and closes it once its Card is lost (`forfeit_lost_compressed`), so the Card's new owner can deposit it.

## Run

```sh
pnpm install
pnpm --filter @kasor/service attestor   # HTTP wrapper around attestDraw, 127.0.0.1:8787 by default
pnpm --filter @kasor/service bot        # the Settle Bot
pnpm --filter @kasor/service test       # unit tests; the LiteSVM test needs target/deploy/kasor.so
pnpm --filter @kasor/service lint
```

Both read their configuration from environment variables, check it at start and stop with every problem listed when it is wrong. Keys are read from files (a JSON array of 64 bytes, as `solana-keygen` writes it) and are never printed. A key file readable by other users is logged as a warning.

### Environment variables

| Variable | Used by | Meaning |
|---|---|---|
| `RPC_URL` | both | Solana RPC endpoint (http or https). Required, and the only place the endpoint is set: every read, the lookup table load and every send go through it. Put a provider's key in this URL in the environment, never in the repo. Solana's public devnet endpoint answers HTTP 429 under load; see "When the RPC endpoint answers 429". |
| `PROGRAM_ID` | both | The Kasor program id. Required. It must equal the id this build of the SDK targets, because the SDK derives every address from it. |
| `CC_API_BASE` | both | Collector Crypt's API, for example `https://dev-gacha.collectorcrypt.com` (devnet) or `https://gacha.collectorcrypt.com`. Required. |
| `CC_MIN_REQUEST_GAP_MS` | both | Least time between two requests to Collector Crypt from one process. Default 1000, least 250. |
| `ATTESTOR_KEY_FILE` | Attestor | Key file of the Attestor. It must be the Attestor named in the program's Config, or every request is refused with `not-the-configured-attestor`. Required. |
| `ATTESTOR_HTTP_HOST` | Attestor | Interface to listen on. Default `127.0.0.1`. |
| `ATTESTOR_HTTP_PORT` | Attestor | Port. Default 8787. |
| `LOOKUP_TABLE` | Attestor | Address lookup table the Draw is built on (the same one the Bot uses). Required: a Draw with a 256-byte memo does not fit in one packet without it, and is refused as `draw-too-large`. |
| `CC_ALLOWANCE_CHECK` | Attestor | `on` (default) or `off`. On, the Attestor reads Collector Crypt's treasury account before co-signing and refuses a Draw whose Quote is above what the delegate may still spend. Off, nothing is read. |
| `CC_TREASURY_ACCOUNT` | Attestor | Collector Crypt's USDC treasury token account (`cc_buyback` pays a Settle from it as a delegate). Required unless the check is off. Mainnet `D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk`, devnet `9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq`. The Quote must name the same account. |
| `ATTESTOR_RATE_LIMIT_PER_MIN` | Attestor | Requests to `/attest` per remote address per minute; more get 429 `rate-limited`. Default 30. |
| `CC_MAX_QUEUE` | Attestor | Most requests waiting for Collector Crypt at once; more are refused (`collector-crypt-busy`). Default 20. |
| `QUOTE_MIN_LIFETIME_SECS` | Attestor | A Quote with less time left than this is refused so the Player can sign and send. Default 60. |
| `PNFT_REVIEWED_RULE_SET_REVISION` | Attestor and the web server | Programmable NFTs, **off unless set**. The revision number of the Metaplex Foundation rule set that was reviewed for this cluster (devnet 2, mainnet 8 at the time of review). Absent: every pNFT Card is refused plainly (`pnft-not-enabled`), which is the setting for a cluster whose program has no pNFT instructions yet. Set: a pNFT is lent against only while that rule set's latest revision is exactly this number. Raise it only after reading the new revision. Needs `PNFT_LOOKUP_TABLE`. |
| `LEGACY_NFT_ENABLED` | Attestor and the web server | Legacy NFT Cards (Token Metadata `NonFungible`, Loan `standard` 2), `on` or `off`, **default `off`**. Off: every legacy Card is refused plainly (`legacy-not-enabled`), whether or not a Loan exists, and the preflight says the same. On: a legacy Card is lent against while the deployed `cc_buyback` is the tested one. It only stops new Draws: the Bot, Reclaim and Forfeit go on for every legacy Loan whatever it says, and the Bot is never told it. Switch it on only after Collector Crypt's API has been seen to quote a legacy Card held by a program address (a fresh Quote naming the real Custody, the Card, the payment mint and the destination) and the production Settle has been simulated with that Quote, the Pool's payout included (ticket 116). Needs `CC_BUYBACK_PROGRAM_HASH` and `PNFT_LOOKUP_TABLE`: a legacy Draw and Settle do not fit in a packet without our table. The Attestor expects a legacy Card's Quote to name `standard: "nft"` (or none) and refuses another (`quote-does-not-match`); mainnet's API used that word for a legacy Card on 2026-12-02 (`test/real-legacy-quote.test.ts`), and it lives in one constant, `QUOTE_STANDARD_LEGACY` in `src/legacy-asset.ts`. The same API refuses a Quote naming a Custody that does not hold the Card (`403 NOT_OWNER`), so the switch-on Quote needs a legacy Card deposited first. |
| `PNFT_LOOKUP_TABLE` | Attestor, Bot and the web server | Our own, frozen lookup table for programmable NFTs, from `pnpm create-pnft-lookup-table` (see below). It is checked at start: it must exist, be owned by the Address Lookup Table program and be an initialized table, have no authority, not be deactivated and hold the program's own accounts, or the service does not start. A pNFT transaction is compressed with this table alone and a Core one with `LOOKUP_TABLE` alone, so the browser, which loads only the Card's own table, can check what the server built. The Attestor needs it exactly when `PNFT_REVIEWED_RULE_SET_REVISION` is set; without it a pNFT Draw is refused as `draw-too-large`. The Bot, without it, alerts a pNFT or legacy Loan once (`pnft-not-configured`) and goes on: every transaction is measured before it is sent, so the Settle, which does not fit without the table, fails as `transaction-too-large` and holds the forfeiture while its Quote covers the debt, and a forfeiture that fits (a legacy one, about 790 bytes) is sent when due for a valid Quote under the debt. The web app takes no setting of its own for it: the browser reads this address from `/api/attest/capabilities` (`pnftTable`), so both sides always use the same table. |
| `COMPRESSED_CARDS_ENABLED` | Attestor and the web server | Compressed Cards (Bubblegum V2 leaves of Collector Crypt's tree, Loan `standard` 3), `on` or `off`, **default `off`**. Off: every compressed Card is refused plainly (`compressed-not-enabled`), whether or not a Loan exists. On: a compressed Card is lent against while the deployed `cc_buyback` is the tested one, read from the DAS API (`getAsset`, `getAssetProof`), so the server's RPC must answer them. It only stops new Draws: the Bot, Reclaim, Forfeit and the closing of a Lost compressed Card go on whatever it says. Switch it on only after the compressed path's audit (ticket 93) and after Collector Crypt's API has quoted a compressed Card held by a program address. Needs `CC_BUYBACK_PROGRAM_HASH` and `COMPRESSED_LOOKUP_TABLE`. The Attestor expects a compressed Card's Quote to name `standard: "cnft-core"` (or none). |
| `COMPRESSED_LOOKUP_TABLE` | Attestor, Bot and the web server | Our own, frozen lookup table for compressed Cards, from `pnpm create-compressed-lookup-table` (as the pNFT one, plus `DESTINATIONS`: the owners Collector Crypt's compressed Quotes send a Card to): a compressed Draw and Settle do not fit in a packet without it. Checked before use like `PNFT_LOOKUP_TABLE` (no authority, active, holding the program's accounts, Bubblegum's programs and Collector Crypt's tree, config and collection). Required with `COMPRESSED_CARDS_ENABLED=on`; for the Bot it needs `CC_BUYBACK_PROGRAM_HASH`, and without it the Bot raises `compressed-not-configured` for a compressed Loan and settles none (a forfeiture that fits, and a Lost compressed Card's closing, still go). |
| `CC_BUYBACK_PROGRAM_HASH` | Attestor, Bot and the web server | The SHA-256 of the `cc_buyback` program the pNFT and legacy Settles were tested against (`pnpm read-program-hash`, 64 hexadecimal digits). Required with `PNFT_REVIEWED_RULE_SET_REVISION` (Attestor) and with `PNFT_LOOKUP_TABLE` (Bot). The Bot reads the policy's rent destination at a fixed place, and an upgrade can change what those bytes mean: while the deployed program differs (or could not be read) the Bot sends nothing for a pNFT or legacy Loan, not even a forfeiture, and raises `cc-buyback-changed`; Core Loans go on. The Attestor reads the same hash (kept five minutes) and, meanwhile, refuses every pNFT Draw and preflight as `pnft-not-enabled`, every legacy one as `legacy-not-enabled` and every compressed one as `compressed-not-enabled`, so nothing new is lent that the Bot would not sell. Required with `LEGACY_NFT_ENABLED=on` and `COMPRESSED_CARDS_ENABLED=on` too, and for the Bot with `COMPRESSED_LOOKUP_TABLE`. For a compressed Loan the Bot holds the Settle and the forfeiture the same way, but still closes one whose Card is lost: that closing calls no `cc_buyback`. |
| `PNFT_REVIEWED_RULE_SET_REVISION` (Bot) | Bot | Optional; needs `PNFT_LOOKUP_TABLE`. Set it wherever pNFT Loans can exist: at every discovery the Bot reads the Foundation rule set's latest revision and tells a person once per change when it is not this number, which covers Cards already held. Whole numbers only. It only alerts, so a Bot for a cluster that lends against legacy Cards but not pNFTs starts with the table and `CC_BUYBACK_PROGRAM_HASH` alone (ticket 117); started that way it logs `rule-set-not-watched` once. |
| `PM_CREATOR` | Attestor (the web server reads `NEXT_PUBLIC_PM_CREATOR`) | Our pm-AMM market creator. With `PM_LOOKUP_TABLE`, a Draw request that carries a `swap` gets the bet in the Draw's own transaction (ticket 46), on this creator's markets only. Set both or neither; without them every such request is refused `swap-unavailable`, unsigned, and the browser borrows nothing for that bet (bets are one approval or none). |
| `PM_LOOKUP_TABLE` | Attestor and the web server | Our market table, from `pnpm pm-lookup-table devnet|mainnet create` (see its header); every market is added with `pnpm pm-lookup-table devnet|mainnet add <market>`. The Attestor reads it at `finalized` and must find the market's six addresses in it, and the market's fee accounts on chain, or it answers `swap-unavailable`. A bundle over 1,232 bytes is `swap-too-large`. The Draw response names the table, and the browser reads it itself before it checks the bundle. |
| `ALERT_WEBHOOK_URL` | Attestor too | The Attestor posts its one alert here (a rule set at an unreviewed revision, at most once an hour) and always logs it as `attestor-alert` at error level. |
| `BOT_KEY_FILE` | Bot | Key file of the Bot. It pays the fees and the rent of the Custody's USDC account (returned in the same transaction). Keep a few tenths of a SOL on it. Required. |
| `LOOKUP_TABLE` | Bot | Address lookup table that makes the Settle transaction fit in one packet (the SDK's `getLookupTableAddresses` lists what it holds). Required. |
| `DISCOVERY_INTERVAL_SECS` | Bot | How often to look for newly drawn Loans (one filtered `getProgramAccounts`). Default 120. |
| `RETRY_BASE_SECS` | Bot | Wait after a first failed attempt; it doubles with each failure. Default 15. |
| `RETRY_MAX_SECS` | Bot | Longest wait between attempts. Default 300. |
| `CONFIRM_TIMEOUT_SECS` | Bot | How long to wait for a Settle to confirm. Default 60. |
| `FORFEIT_WHEN_UNKNOWN_AFTER_SECS` | Bot | The operator's one switch for every Loan at once, **unset by default**: when Collector Crypt gave no clear answer (outage, float, rate limit) this long after a Loan's forfeiture time, forfeit anyway. Never for `card-invalid`, `not-owner`, `signer-mismatch` or `rejected`, which need a person, and never per Loan. The Bot logs `forfeit-when-unknown-enabled` at error level when it starts with it on. At least 3600. |
| `EMAIL_STORE_DIR` | both | **Refuses to start when set, for now.** The email is switched off: the code and its tests exist, but three things (exactly one message, the store's upkeep, when the message goes out) are open and must be finished first. Unset, an address in a request is refused (`email-unavailable`) and `GET /api/attest/capabilities` says `{"email": false}`. Switching it on later means setting `EMAIL_READY` in `src/env.ts`, with its test. |
| `ALLOWED_PLAYERS` | Attestor and the web server | **Required.** Comma separated wallet addresses the Attestor signs for, or the single character `*` for everyone. Absent, empty or misspelled (`everyone`, `all`, a list that holds `*`) stops the start. A wallet off the list is refused with `player-not-allowed`, and the refusal shows both totals. The web server reads it with the same parser (`attestorGateFromEnv`) and signs no Draw at all when it does not parse. The start log (`attestor-listening`, and `attestor-gate` in the web server) says `everyone` or `list of N`. |
| `BOT_STATE_DIR` | Bot | **Required.** Where a Settle's signature is written down before the transaction is broadcast, one private file per Loan, so an RPC error or a restart never loses "outcome unknown". |
| `EMAIL_SENDER` | Bot | Default and only value `logging`: the sender logs `email-logged-not-sent` and sends nothing, and the Bot says so at start (`email-sender-logging-only`). No vendor is implemented. |
| `GRACE_RETRY_SECS` | Bot | After a Loan's Buyback Window has ended, a Settle can still land until a `forfeit` does, so the Bot keeps asking at this interval (a few times a day). Default 21600, least 600. |
| `ALERT_WEBHOOK_URL` | Bot | If set, one POST (JSON, with a `text` field) for each Loan not settled before its Buyback Window ends. The alert is always logged at error level. |
| `DRY_RUN` | Bot | `1` sends nothing: each Settle and Forfeit is signed and simulated, then handled as a send that failed with the error `dry run, not sent: simulation succeeded (N compute units)` (or `simulation failed {…}`). A Settle logs `settle-failed` and a Forfeit `forfeit-failed` (or `forfeit-not-open-yet`, `legacy-card-frozen` when the simulation says so), and their alerts go out as for a real failure, so a webhook reader sees "failed" for every dry run. Nothing is written to `BOT_STATE_DIR`. Default off. |
| `BOT_MIN_LAMPORTS` | Bot | The Bot warns when its balance is below this. Default 50,000,000. |

## Importing

Package `@kasor/service` (`apps/service/package.json`), entry `src/index.ts`: TypeScript source with no build step, like `@kasor/sdk`, so the importing app's bundler or `tsx` transpiles it. Add `"@kasor/service": "workspace:*"`. It exports `attestDraw`, `createAttestor(deps)`, `createChain`, `createCollectorCrypt`, `loadSigner`, `createAttestorServer` and `SettleBot`. An importing server needs the Attestor key file path, an RPC URL and Collector Crypt's API base URL, all passed as arguments to those factories; it reads no environment variable itself.

## The Attestor

```ts
import { attestDraw } from "@kasor/service";

const outcome = await attestDraw(
  { card, player, principal: "20000000", termsVersion: 3, maxFee: "200000", minDeadline: "1795358941", quote }, // quote: the `quote` of Collector Crypt's response for the Card's Custody
  { attestor, chain, cc },                         // attestor: KeyPairSigner; chain: createChain(...); cc: createCollectorCrypt(...)
);
if (outcome.ok) outcome.transaction; // base64 wire transaction: the Player signs it and sends it
else outcome.reason;                 // why it was refused, or `collector-crypt-unreachable` / `collector-crypt-busy` / `chain-unreachable`
```

The request carries what the Player was shown and accepted, all three required and none defaulted: `termsVersion` (a number, this build serves `TERMS_VERSION` only), `maxFee` (USDC base units, a digit string or bigint) and `minDeadline` (unix seconds). A request without them, such as an old browser tab sends, is refused as `invalid-request`. The three are written into `draw` as asked, and the pre-signing check refuses a transaction whose values differ. The request carries no window end. The Attestor reads `buybackExpiresAt` from Collector Crypt itself and states that as the Loan's `window_end`. It refuses, before anything is signed, what the program would refuse, with these reasons: `invalid-request`, `loan-not-found`, `loan-already-drawn`, `not-the-loans-player`, `paused`, `not-the-configured-attestor`, `card-not-in-custody`, `player-usdc-account-missing`, `treasury-not-set` (the Config's Treasury is unset), `above-total-cap-forfeited-principal` (open principal plus forfeited principal not yet paid back would pass the cap), `player-not-allowed`, `email-unavailable`, `no-buyback`, `quote-expired`, `quote-does-not-match` (the Quote is not Collector Crypt's offer for this Card's Custody), `window-ended`, `window-too-far`, `too-little-time-left`, `below-smallest-draw`, `above-share-limit`, `above-loan-cap`, `above-total-cap`, `draw-too-large`, `terms-version-unsupported`, `fee-above-max` (the fee the Config implies is above `maxFee`), `deadline-below-min` (the Deadline it implies is earlier than `minDeadline`), `buyback-allowance-too-low` and `buyback-allowance-unavailable` (see below; the web app shows one sentence for both: Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it). The Attestor does not judge the Quote's signature; the program does on chain.

The transaction is the Player's to pay for (the Player is the fee payer) and holds exactly three instructions, with the Loan's current number as `expected_loan_number` and the Player's Claim account (created by `draw`, rent paid by the Player the first time): compute budget, Collector Crypt's own Ed25519 verification, and `draw`. Before signing, the Attestor decodes what it built and refuses unless only `draw` lists its key and `draw` carries the Card, principal and window end it computed. The result also reports the fee, the Floor, the window end and the Deadline the Config implies.

### HTTP

`POST /attest` with `{ "card", "player", "principal", "quote" }` (JSON, at most 64 KiB):

| Status | Body |
|---|---|
| 200 | `{ ok: true, transaction, blockhash, lastValidBlockHeight, draw: { card, custody, loan, player, attestor, principal, fee, floor, windowEnd, deadline } }`, numbers as strings |
| 422 | `{ ok: false, kind: "refused", reason, message }` |
| 429 | `{ ok: false, kind: "rate-limited", reason: "rate-limited", message }` with `Retry-After` |
| 503 | `{ ok: false, kind: "unavailable", reason, message }`: the chain or Collector Crypt could not be reached; try again |
| 400, 404, 405, 413, 500 | unreadable JSON, unknown path, wrong method, body too large, an unexpected failure (logged, not described) |

`GET /health` answers `{ ok: true, attestor }` with the Attestor's public key. The server has no authentication and listens on localhost by default: put it behind the web app's server rather than on a public address.

### The preflight

`POST /preflight` (the HTTP wrapper) and `POST /api/attest/preflight` (the web server) take `{ player, principal, price?, card? }`, `price` being the Card's Buyback Price in USDC base units when the page knows it and `card` the Card's address (a programmable NFT then also gets the checks of the section below that need no Custody and no Quote), and answer before the Deposit whether this Player would be refused: the allow-list, paused, no Treasury, the allowance check (only with a price), then the size limits (smallest Draw, the share of the price when given, the largest Loan, the cap with and without forfeited principal). `preflightDraw` uses the same functions as `attestDraw` for each check, so the reason codes and their order are the same, and a test runs both for the same inputs. It signs nothing, stores nothing and fetches no blockhash; the real path keeps all its checks, so the preflight is a courtesy and never a gate. It is rate limited like the attest route.

### The totals the cap check read

Every outcome after the Config was read carries `totals`: `outstandingPrincipal`, `forfeitedUnpaid` and `maxOutstanding` (USDC base units, strings over HTTP). The HTTP wrapper logs them on `draw-attested` and `draw-refused`, so a refusal of a wallet off `ALLOWED_PLAYERS` shows both totals. A wallet off the list is refused after the Config is read and before anything about the Loan, the Card or Collector Crypt is looked at.

### The buyback allowance

`cc_buyback` pays a Settle from Collector Crypt's USDC treasury account as a delegate with a spending allowance. Before co-signing, the Attestor reads that account (`CC_TREASURY_ACCOUNT`; `readTokenAllowance`) and refuses: `buyback-allowance-too-low` when the Quote's price is above the delegated amount (equal passes); `buyback-allowance-unavailable` when the account is missing or is not a token account, has no delegate or a delegate other than the Config's policy account, is not the account the Quote names, or cannot be read (it fails closed). The rule looks at one Draw at a time: it does not add up the Floors of Loans that are already open. `pnpm --filter @kasor/service read-allowance` reads the account read-only and prints the slot.

## The Settle Bot

On start and then every `DISCOVERY_INTERVAL_SECS` it reads the open (`Drawn`) Loans. It looks at each Loan again only when its Deadline comes (plus 2 seconds), not in between. Then it re-reads the Loan, asks Collector Crypt for a Quote naming the Custody, and asks the SDK's Settle rule (`settleRule`, the program's `rules::check_caller_and_price` held to it by `programs/kasor/tests/cases/settle_rule.json`) whether a stranger may sell at that price now: at or above the Loan's Floor from the Deadline, or, from `recovery_at`, at or above principal plus fee. If it may, the Bot builds and sends Settle. The Bot is always a stranger: the Player's share goes to the Player's Claim account, which `draw` created, and the Bot never names or creates the Player's own USDC account. Every step of a job uses the Loan number found at discovery as `expected_loan_number`. These are logged as separate events (one JSON object per line):

| Event | Meaning |
|---|---|
| `loan-discovered` | A drawn Loan was found; its Deadline and window end. |
| `quote-unavailable` | No Quote, with `cause`: `api-down`, `rate-limited`, `insufficient-float`, `card-invalid`, `not-owner`, `signer-mismatch` or `rejected`. Retried. |
| `price-below-floor` | The Quote's price is under the Floor and the Loan's `recovery_at` has not come. Not sent; retried, and never later than `recovery_at`. |
| `price-below-debt` | From `recovery_at` the Floor no longer applies, but the price does not cover principal plus fee. Not sent; retried. |
| `loan-number-changed` | The Card now has a different Loan number than the one discovered (a new Deposit); the job is dropped and the new Loan is found at the next discovery. |
| `settle-failed` | The transaction failed, with the program's error name when there is one. Retried. |
| `loan-forfeited` | Someone's `forfeit` closed the Loan (from its `Forfeited` event: principal, receipt balance and what was swept). The job is finished, not an error. |
| `loan-forfeit-sent` | The Bot's own `forfeit` confirmed; one alert `forfeit-sent`. |
| `forfeit-failed` | A `forfeit` failed (a frozen Card leaves everything unchanged): error level, one alert, tried again at the earliest an hour later, never in a loop. |
| `forfeit-held-unknown-quote` | The forfeiture time has come and Collector Crypt gave no Quote and no clear answer (anything except a real Quote under the debt): not forfeited, the alert repeats at most once a day, and the Bot keeps asking at `GRACE_RETRY_SECS`. |
| `quote-invalid` | The first Quote for a Loan whose signer, Custody or policy could not be validated: alert at once; it is still settled on when its price covers the debt. |
| `forfeit-held-covering-quote` | The forfeiture time has come and a covering Quote exists whose Settle keeps failing: not forfeited, one alert, a person looks. |
| `settle-not-confirmed` | A Settle was sent and its outcome is unknown: one alert; nothing else (no new Settle, no forfeit) is sent for the Loan until its signature's status is known. |
| `email-activated` | The address left at a Draw became active because the Attestor's signature it was kept under was found in a transaction that landed for the Loan. |
| `email-sent` / `email-not-sent` | The one message was sent / was only logged by the logging sender (recorded as logged, not sent). |
| `email-failed`, `email-send-unresolved` | A send threw or has a marker with no result: it is never repeated, one alert tells a person. |
| `quote-standard-unexpected` | Collector Crypt's Quote says a kind of Card (`core` or `pnft`) other than the Loan's, or, for a pNFT Loan, nothing. The field is not signed, so the Bot goes by the Loan and the signed fields and settles or forfeits as usual; a person is told once so the difference is looked at. |
| `card-unreadable` | The Card's account (a pNFT's Metadata) is missing or not the expected kind. One alert, nothing sent, nothing forfeited. |
| `rule-set-unreadable`, `card-cannot-be-moved` | A Metadata whose shape the Bot cannot read: it alerts, simulates with the Foundation rule set and then with none, and sends what Token Metadata or Auth Rules accept. If both refuse, `card-cannot-be-moved` and nothing is sent. A simulation that fails in any other program goes through the normal failure handling. |
| `cc-buyback-changed` | The deployed `cc_buyback` is not the program `CC_BUYBACK_PROGRAM_HASH` names (or could not be read): nothing is sent for pNFT or legacy Loans. |
| `unsupported-standard` | A Loan of a kind the Bot does not know: error level, one alert, looked at again in an hour, nothing sent and nothing forfeited. |
| `pnft-not-configured` | A pNFT or legacy Loan with no `PNFT_LOOKUP_TABLE`: error level, one alert. Its Settle does not fit and is not sent; a forfeiture that fits is still sent when due. |
| `legacy-card-frozen` | A legacy Card's token account is frozen in Custody (the Attestor at a Draw, or the program's `LegacyCardFrozen` at a Settle or forfeiture): Token Metadata may have changed the Card. One alert, looked at again in an hour, nothing else sent and nothing forfeited. |
| `transaction-too-large` | A Settle or forfeiture was measured over the 1,232-byte packet and was not sent; one alert. A Settle is not forfeited for it. |
| `loan-job-failed` | One Loan's pass threw: that Loan waits longer after each failure and one alert is raised; the other Loans are not affected. |
| `forfeit-not-open-yet` | `forfeit` was refused as not open yet (the cluster's clock): tried again a minute later, no alert. |
| `loan-settled-by-other`, `loan-reclaimed` | Someone else's Settle, or the Player's Reclaim, closed the Loan first. Dropped. |
| `loan-closed-by-other` | The Loan is gone and the history shows no exit event (or could not be read). Dropped. |
| `loan-settled` | Settled, with the signature, the price, the Floor and `recovering` (`recovery_at` had come). |
| `unsettled-at-window-end` | Error level, and one webhook POST: the Loan was still open when its Buyback Window ended. |
| `bot-balance-low`, `discovery-failed`, `card-unreadable`, `alert-delivery-failed` | Operational warnings. |

What the Bot does next for a Loan is decided in one pure function, `decide` in `src/bot-decision.ts`: from the Loan, its tracked state, the time, the settings and whatever has been read in this look (the status of a Settle already sent, the Card, the Quote, how a Settle or forfeiture attempt ended), it returns the one next thing (read the Card, ask for a Quote, send a Settle, send a forfeiture, wait, or hold for a person), the log lines and alerts to say first, and the Loan's next tracked state. `SettleBot` in `src/bot.ts` only carries that out: it reads, sends, keeps the stores, writes a Settle's signature down before the broadcast and raises each alert once. A new rule about settling, waiting or forfeiting goes into `decide`, with a row in `test/bot-decision.test.ts`; `test/bot*.test.ts` test that the Bot does what it is told.

A retry waits `RETRY_BASE_SECS`, then twice as long each time up to `RETRY_MAX_SECS` (with 20% jitter), and never past the window's end. Requests to Collector Crypt go one at a time with at least `CC_MIN_REQUEST_GAP_MS` between them, and each attempt asks for a fresh Quote because a Quote lives only 600 seconds. At the end of the Buyback Window the Bot raises the alert once and then goes on asking every `GRACE_RETRY_SECS` through the Grace Period, because a Settle still works until a Default Sale lands.

### Forfeiture

A Loan drawn under terms version 3 that nothing has settled becomes forfeitable at `max(window_end, drawn_at + 72 hours) + 7 days` (`forfeitStart`, the program's arithmetic, tested at the second); the Bot sends 45 seconds later, so the cluster's clock is surely past it, and treats `ForfeitNotOpen` as "not yet". The Card then goes to the Treasury named in the Config; the Bot never receives it, and it forfeits **every** eligible Loan, not a chosen few.

What "no covering Quote" is. The Bot keeps asking Collector Crypt after the window's end and **Settles whenever a Quote covers the debt**. It forfeits only on a Quote that could have been settled on had its price been higher: its Ed25519 message is the digest of this Custody and this Card (the function the Attestor uses), it is signed by the quote signer in the policy account, it has not expired and its price is above zero (`quote-invalid:<why>` otherwise, which is unknown), and whose price is below principal plus fee. That rule gates the forfeit only, not the Settle: a Quote the Bot cannot validate whose price covers the debt is settled on as before, since `cc_buyback` verifies the Quote and the payout rule checks the USDC received; the first one that names another signer, another Custody or an unreadable policy raises `quote-invalid` at once. Every other answer is **unknown** and never forfeits by itself: out of float, 401, 403, 404, 400, 5xx, 429, busy, a signer mismatch, `not-owner`, `card-invalid`, a network failure, a malformed Quote. For those the Bot keeps asking at `GRACE_RETRY_SECS`, logs `forfeit-held-unknown-quote` and alerts at most once a day. What Collector Crypt answers for a Card whose window has ended is not established: the research saw `{"available":false}` for old mainnet Cards and for fresh pulls alike, so that answer is not taken as a refusal until a window-ended Card has been seen. The operator's one switch, `FORFEIT_WHEN_UNKNOWN_AFTER_SECS` (unset by default, for all Loans at once, logged at error level at start), forfeits after that long, counted from when the answers became unknown without a break (any valid Quote that is not under the debt, such as a covering Quote whose Settle fails, ends the run), except for the causes that need a person and for `quote-invalid`.

If a covering Quote's Settle fails, the Bot does not forfeit: it alerts (`settle-failed`, and `forfeit-held-covering-quote` at the forfeiture time) and keeps trying, because the Player is owed the surplus. A Settle whose outcome is unknown blocks everything for that Loan until its signature's status is known; its signature is on disk before the broadcast. A Loan of version 1 is never forfeited. If a Loan's settle state file cannot be read, a Settle may be pending in it: the Loan is still looked after (a Settle is harmless to repeat) but is not forfeited, and `settle-state-unreadable` is raised once, until the file reads again.

### Programmable NFTs

A Loan's `standard` (0 Core, 1 pNFT, 2 legacy NFT) decides everything the Attestor and the Bot read or build; any other number is refused by the Attestor (`unsupported-standard`) and alerted by the Bot, never guessed. The Attestor, for a pNFT, refuses before it signs (reasons `pnft-not-enabled`, `card-not-a-pnft`, `card-not-collector-crypts`, `rule-set-not-allowed`, `rule-set-revision-unreviewed`, `card-encumbered`, `card-not-in-custody`): the Card's Metadata is a programmable NFT of Collector Crypt's verified collection that names no rule set or the Foundation one, the rule set's **latest revision equals the number reviewed for the cluster** (`PNFT_REVIEWED_RULE_SET_REVISION`), and the Custody holds it cleanly (one token, no SPL delegate or close authority, a TokenRecord that is unlocked with no delegate and no locked transfer). A new revision of the rule set could make Cards in our Custody impossible to move (an old mainnet revision did), so one that was not reviewed refuses every pNFT Draw and raises an alert; Cards already in a Custody stay exposed, which is the risk accepted on 2026-11-24. The Attestor takes the Card's standard from the Loan on chain, never from the Quote the client sent. The same checks that need no Loan and no Quote run in the preflight (`card` in its request), from the same code. The Draw is `draw_pnft`, checked before signing by the same `verifyDrawTransaction` as a Core Draw.

The Bot settles a pNFT Loan with `settle_pnft` (the Bot is the caller and the plain-wallet payer; the rent destination is read from the key at bytes 1676..1708 of Collector Crypt's policy at **every** sale), and forfeits with `forfeit_pnft` (it pays for the Treasury's token account and TokenRecord when they are absent, about 3 million lamports: keep SOL on the Bot's key). It passes the rule set the Metadata names **now**, whatever it is, and lets Token Metadata decide: the allow-list is the Attestor's, at the Draw. The rules are those of a Core Card: Settle first; a Quote must be valid to count as under the debt; nothing is forfeited while a Settle's outcome is unknown. Every transaction is measured before it is sent, and one over 1,232 bytes is refused with an alert instead of being sent.

**Legacy NFT Cards (standard 2).** The Attestor, for a legacy Card, refuses before it signs (reasons `legacy-not-enabled`, `card-not-a-legacy-nft`, `card-not-collector-crypts`, `card-not-in-custody`, `card-encumbered`, `quote-does-not-match`): the Metadata is token standard `NonFungible` with no programmable configuration and no collection details, in Collector Crypt's verified collection, and the Custody's associated token account holds one token, initialized and not frozen, with no delegate and no close authority. There is no rule set and no TokenRecord. A frozen account in Custody is the one sign that Token Metadata changed the Card, and also raises a `legacy-card-frozen` alert. The Draw is `draw_legacy`, compressed with our table alone and checked by `verifyDrawTransaction` with `standard: 2`. The Bot settles and forfeits a legacy Loan with `settle_legacy` and `forfeit_legacy` under the same watch of `cc_buyback` as a pNFT; a Settle or forfeiture the program refuses with `LegacyCardFrozen` raises `legacy-card-frozen` once, is looked at again in an hour and is never forfeited.

**Our own lookup table only, never Collector Crypt's:** theirs has a live authority and could be deactivated. `pnpm create-pnft-lookup-table` (see its header) creates ours with Collector Crypt's entries plus ours, freezes it so nobody can change it, checks what is on chain and prints the address for `PNFT_LOOKUP_TABLE`; `pnpm create-compressed-lookup-table` does the same for `COMPRESSED_LOOKUP_TABLE`. Without `--send` either only prints the plan.

**Deployment order.** Until a cluster's program has the pNFT instructions, leave `PNFT_REVIEWED_RULE_SET_REVISION` unset: the Attestor then refuses any pNFT Card plainly, so the program and this service can be deployed in either order and nothing is lent against a Card the Bot cannot sell. Switch it on only after the program upgrade, the table, and a Bot running with `PNFT_LOOKUP_TABLE`. After any `cc_buyback` upgrade, re-check the policy layout (the rent destination at bytes 1676..1708), dump the new binary into both test fixtures and re-run **both** the pNFT and the legacy Settle tests (`pnft_settle.rs` and `legacy_settle.rs`: the hash gates both, and `cc_buyback` recognises each Card's transfer by its program, so one passing says nothing of the other), and only then set `CC_BUYBACK_PROGRAM_HASH` to the new `pnpm read-program-hash`: the Bot compares the deployed program's hash with it at every discovery and sends nothing for a pNFT or legacy Loan while they differ.

### Email

A Player may leave an address at the Draw (`email` in the request; `GET /api/attest/capabilities` on the web server says whether a store exists). It is kept **pending**, under the Attestor's own signature of the attested message, and becomes **active** only when the Bot finds a landed transaction for that Loan that carries that signature; pending records of Draws that did not land (or were never drawn within 30 minutes) are deleted, and two addresses left for the identical message are both dropped. An active address is deleted when the Loan closes however it closes. When a Settle that was due has not confirmed and the Deadline is at least 15 minutes past with the Loan still open, the Bot sends exactly one message (what is owed, the date the Card becomes ours, the two things the Player can do), and none when no address was left. A "sending" marker is written before the send, so a send that may have happened is never repeated. **No sender exists yet:** `EMAIL_SENDER=logging` only logs, the record says "logged, not sent", and the ticket's email criterion stays open. A real sender needs a vendor account, a verified sending domain with SPF and DKIM, an API key as a secret, and one Unix user for the Attestor and the Bot sharing `EMAIL_STORE_DIR`.

Anyone may Settle after the Deadline, so a second Bot, or a person, can run beside this one: the first Settle wins and the other sees `loan-closed-by-other`.

## Tests

`test/` holds the unit tests (Collector Crypt client with saved real responses, the Attestor's refusals and transaction, the HTTP wrapper, configuration, the Bot) and `test/integration.test.ts`, which runs both parts against the real program, `cc_buyback` and Metaplex Core in LiteSVM. Build the program first (`./scripts/build.sh`): the integration test needs `target/deploy/kasor.so` and is skipped without it. `test/integration-pnft.test.ts` does the same for a programmable NFT on the real Token Metadata and Auth Rules binaries (`PNFT_CLUSTER=mainnet` for the mainnet pair and rule set): a Draw through the Attestor, the Bot's Settle at the Deadline, its forfeiture, and a refused rule-set revision.

`scripts/` has the devnet runs: `devnet-deposit.ts` and `devnet-attest.ts` (see the headers).

## Run the Settle Bot as a service

The Bot is one long-running process. A systemd user service works well (enable lingering so it survives logout and starts at boot): run it from its own checkout, keep the key file and the environment file outside the repository with mode 600, set `Restart=on-failure`, and do not restart after a configuration error, which exits with status 2.

```ini
[Service]
WorkingDirectory=%h/kasor-bot/apps/service
EnvironmentFile=%h/.config/kasor-bot/bot.env
ExecStart=/usr/bin/env pnpm bot
Restart=on-failure
RestartPreventExitStatus=2
MemoryMax=512M

[Install]
WantedBy=default.target
```

```sh
systemctl --user status kasor-bot.service        # state
journalctl --user -u kasor-bot.service -f        # logs, one JSON object per line
journalctl --user -u kasor-bot.service --since today | grep -E '"event":"(loan-settled|unsettled-at-window-end|settle-failed)"'
```

To update, check out the new commit, run `pnpm install --frozen-lockfile --filter @kasor/service...` and restart the service.

Run only one Bot per cluster: two would race for each Loan (the loser logs `loan-closed-by-other`, which is harmless, but fees are wasted). A Bot started on a laptop for a test must be stopped before the service is relied on. The Bot's key needs a few tenths of a SOL: the log warns with `bot-balance-low` below `BOT_MIN_LAMPORTS`.

## When the RPC endpoint answers 429

Every RPC request goes through one client (`src/rpc-retry.ts`). An HTTP 429 is retried up to 5 times, waiting 0.5 s, 1 s, 2 s, 4 s and 8 s (each with 20% jitter); a `Retry-After` header is used instead when the server sends one, capped at 15 s. Other errors are not retried here. A retry sends the same bytes, so a retried `sendTransaction` cannot send a second transaction. Each wait is logged as `rpc-rate-limited` at warn level and raises no alert. Only when all 5 retries also get a 429 does the request fail; that failure is then handled like any other RPC error: the Loan's pass is retried after `RETRY_BASE_SECS`, doubling up to `RETRY_MAX_SECS`, and the `loan-job-failed` alert goes out once for that Loan, not once per attempt. If the log shows `rpc-rate-limited` often, point `RPC_URL` at an endpoint with a higher limit.
