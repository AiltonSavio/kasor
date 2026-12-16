# @kasor/checkout

Opens Kasor's pack checkout from another app's deposit. The Player buys a Pack, sells the Card it pulls and returns to the app to finish the deposit. Devnet only for now.

## Walk-through

Ben runs a perps app. Kasor registers it by hand as `ben-perps`, with its return address `https://perps.example/deposit`, its colours, its Packs and the hash of a server key. Ben keeps the key on his server.

1. Ana presses "Deposit with a pack". During that click, Ben's page calls `openPackCheckout`, and its `session` function asks Ben's server for a session.
2. Ben's server opens one with its key and Ana's account as the reference:

   ```http
   POST https://devnet.kasor.app/api/checkout/sessions
   Authorization: Bearer <key>
   {"app": "ben-perps", "returnUrl": "https://perps.example/deposit", "reference": "ana-17"}
   ```

   The answer's `session.id` goes back to the page.
3. Kasor's window opens in Ben's colours: a popup with a mouse, or the whole page on a phone. Ana pays $25, pulls a Card that sells for $32.30, and presses "Sell and deposit $32.30".
4. Once the sale and any swap are settled, the window automatically hands back `{status: "sold", session, amount: "32300000"}`: in the popup's promise, or on Ben's return address after a redirect, where `readCheckoutReturn()` reads it.
5. That result is a hint. Ben's server claims the session with its key, `POST /api/checkout/sessions/<id>/claim`. The claim succeeds once, and only for a sale Kasor read from the chain. Its receipt carries the wallet, the Pack's payment, the Card, and the sale's amount and signature.
6. The 32.30 USDC is in Ana's wallet, not Ben's. Ben's app asks Ana for its usual deposit, suggesting the receipt's amount, and credits only what that deposit brings.

## In the page

```ts
import { openPackCheckout, readCheckoutReturn } from "@kasor/checkout";

button.onclick = () =>
  openPackCheckout({
    session: () => fetch("/my-server/checkout-session", { method: "POST" }).then((r) => r.json()).then((j) => j.id),
  }).then(handle);

const returned = readCheckoutReturn(); // after a phone's redirect
if (returned) handle(returned);
```

A result is `sold`, `kept`, `closed` or `failed`, with the session's id when there is one. `closed` means the window closed before it told how the session ended: the Player may have left before paying, or sold and then closed the window. So ask your server about every result that names a session, `closed` included. A paid Pack whose Card was neither sold nor kept is offered again the next time the Player opens a checkout from the same app.

The window opens only a session your server opened: the return address comes from that session, which Kasor checked against the app's registered ones.

## On the server

| Call | With the key | What it does |
|---|---|---|
| `POST /api/checkout/sessions` | yes | Opens a session for the app. |
| `GET /api/checkout/sessions/<id>/result` | yes | The receipt, at any state. |
| `POST /api/checkout/sessions/<id>/claim` | yes | The receipt, once, for a sold session: `ALREADY_CLAIMED` (409) after that, `NOT_SOLD` (409) before. |
| `GET /api/checkout/rips?app=<id>` | yes | Every paid and delivered Pack through the app's checkout, with Kasor's Pack Fee, the app's share and the total. Half the share is earned on delivery and half when the Card sells through checkout. Refunded Packs earn nothing. |

## How the window looks

The app's server sets it in code: `look` in the body that opens a session. Every field is optional; one left out keeps Kasor's window as it comes.

| Field | Takes | Without it |
|---|---|---|
| `colors` | any of `accent`, `background`, `text` as `#rrggbb` | the registration's colours |
| `packImage` | an image: the Pack's main mark, with the app's name above it | Kasor's seal |
| `cardBack` | an image: the circle on the Card's back | a plain circle |
| `ribbon` | `"show"` or `"hide"`: the band round the Card in the rip | `"show"` |
| `reveal` | `"rip"`, `"review"` or `"none"`: what plays between the payment and the Card | `"rip"` |

An image is a data URL of a still PNG, WebP or JPEG of at most 64 KiB and 1024 by 1024 pixels. The words need 4.5:1 against the background, and so does the accent (Sell is the background colour on the accent). `readLook(look)` runs Kasor's checks, apart from the colours left to the registration; Kasor refuses anything else with `BAD_LOOK`, naming the field and what it takes, and an open request past 192 KiB with `TOO_LARGE`. A session keeps its look until it ends. With `reveal` at `"review"` or `"none"`, the Card's screen still shows its name, grade and sale price before the Player can sell.

An app that takes deposits in a token other than USDC names its mint when it registers (`depositToken`). The window shows the estimated token amount at CoinGecko’s price. Kasor issues the sale and swap for the window using the session id. The Player reviews the minimum received and SOL required before signing. Kasor sends the signed transaction and checks finality. Where a combined transaction cannot fit, the sale and conversion take separate approvals. The package API, `/result`, `/claim` and sale receipt are unchanged. A swap is refused when the market fails CoinGecko’s checks or the swap would move the price more than 5%. The receipt's `depositToken` names the token, and `swap` (`signature`, `mint`, `amount`, `decimals`) a swap the server read from the chain.

Kasor leaves collection and verification of the deposit to the app. A redirect clears every reserved checkout field before adding the current result. Both popup and redirect keep the sale's USDC base units in `amount`. A token result adds `deposit` with `mint`, `amount` in token base units and `decimals`. The claimed receipt carries the same `deposit`. On devnet a CoinGecko conversion is stored separately as `rehearsedSwap` with `rehearsed: true`. While pricing is unavailable, the window waits and a claim returns HTTP 409 with `SWAP_PENDING`. A later session read stores the first available amount. Only the sale moved USDC on devnet.

Refusals carry a `code`: `UNKNOWN_APP`, `WRONG_KEY`, `RETURN_NOT_ALLOWED`, `BAD_REFERENCE`, and `CHECKOUT_OFF` (503) on a server that cannot check a sale, such as mainnet for now. Amounts are USDC base units (6 decimals) as strings. Why the sale is read from the chain: [ADR 0015](../../docs/adr/0015-pack-checkout-ends-on-a-sale-read-from-the-chain.md). A working example: [`apps/checkout-demo`](../../apps/checkout-demo). The same guide for people and coding agents is served by the site at `/developers/checkout` and `/developers/checkout.md`.
