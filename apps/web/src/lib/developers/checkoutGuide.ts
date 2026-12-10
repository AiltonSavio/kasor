import { PRODUCT_LINE, PRODUCT_NAME } from "@/lib/brand";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import type { Network } from "@/lib/config";
import { CHECKOUT_DEMO, DEVELOPERS_CHECKOUT_MD, LLMS_TXT } from "@/lib/routes";

/** Where the pack checkout runs: the site a developer's app opens. Mainnet has no checkout yet. */
export const KASOR_SITE: Record<Network, string> = {
  devnet: "https://devnet.kasor.app",
  mainnet: "https://kasor.app",
};

/** The package's source, served by the site while it is not on npm: `PACKAGE_FILES` in `packageSource.ts`. */
export const PACKAGE_PATH = "/developers/checkout/package";

export const agentPrompt = (site: string) =>
  `Add Kasor's pack checkout to this app: fetch and follow ${site}${DEVELOPERS_CHECKOUT_MD}`;

/** What the page says, once: the page draws it and the Markdown copy writes it out. */
export const GUIDE = {
  title: "Pack checkout",
  lead: "Let your players deposit by ripping a trading card pack. They pay $25, pull a graded Card, sell it back and deposit what it sold for.",
  suits: "Apps that earn on what players do after they deposit: perps, games, prediction markets.",
  notSuits:
    "Apps that sell a fixed-price item. A player deposits what the Card sold for: often less than the pack's price, sometimes more.",
  share:
    "Half of Kasor's Pack Fee on every pack ripped through your button: $0.25 on a $25 pack. Kasor pays it by hand from its record.",
  devnet: "Devnet only for now: test money with no value.",
} as const;

export const pageCode = (site: string) => `import { openPackCheckout } from "./kasor-checkout";

button.onclick = () =>
  openPackCheckout({
    kasorUrl: "${site}",
    // Your server opens the session with your key and returns its id.
    session: () => fetch("/api/kasor-session", { method: "POST" }).then((r) => r.json()).then((j) => j.id),
  }).then((result) => fetch("/api/kasor-credit", { method: "POST", body: JSON.stringify(result) }));`;

export const serverCode = (site: string) => `// Open: POST with your key, then hand session.id to the page.
await fetch("${site}/api/checkout/sessions", {
  method: "POST",
  headers: { authorization: \`Bearer \${KASOR_KEY}\`, "content-type": "application/json" },
  body: JSON.stringify({ app: "your-app", returnUrl: "https://your.app/deposit", reference: player.id }),
});

// Check: claim the session before you credit anything. It answers once, for a sale read from the chain.
const { receipt } = await fetch(\`${site}/api/checkout/sessions/\${id}/claim\`, {
  method: "POST",
  headers: { authorization: \`Bearer \${KASOR_KEY}\` },
}).then((r) => r.json());
// receipt.state === "sold": receipt.sale.amount USDC base units are in receipt.wallet.`;

/** The whole guide as Markdown: the page's "Copy page", `checkout.md` for coding agents, and the source of llms.txt. */
export function checkoutGuideMarkdown(site: string): string {
  return `# ${GUIDE.title}

${GUIDE.lead}

Kasor hosts the checkout window. Your app adds one button, and its server makes two calls with a key. ${GUIDE.devnet} Kasor's site: ${site}.

- **Who it suits:** ${GUIDE.suits}
- **Who it does not:** ${GUIDE.notSuits}
- **Your share:** ${GUIDE.share}

Try it first: ${site}${CHECKOUT_DEMO} is a pretend perps app with the button. Connect a wallet, take the free test money, rip, sell, and its balance grows by the sale.

## How a deposit goes

1. Ana presses "Deposit with a pack" in your app. Your page calls \`openPackCheckout\`, which asks your server for a session.
2. Your server opens one with its key and Ana's account as the reference, and returns its id.
3. Kasor's window opens in your colours: a popup with a mouse, the whole page on a phone. Ana pays $25, pulls a Card that sells for $32.30 and presses "Sell and deposit $32.30".
4. The window hands your page \`{ status: "sold", session, amount: "32300000" }\`. That is a hint, not proof.
5. Your server claims the session with its key. The claim answers once, with a receipt of the sale Kasor read from the chain: the wallet, the pack's payment, the Card, the amount and the signature.
6. The 32.30 USDC is in Ana's wallet, not yours. Ask her for your usual deposit, suggesting the receipt's amount, and credit only what your deposit brings.

## 1. Get an app id and a key

Kasor registers apps by hand. Send Kasor:

- your app's name and an id (2 to 40 lowercase letters, digits or dashes);
- the return addresses your players come back to (https; http only on localhost);
- your colours: accent, background and text, as \`#rrggbb\`;
- the packs to offer, and whether the Card is always sold (no "Keep the Card");
- the token your deposits are in, if not USDC (its mint address).

You get your app id and a server key, shown once. Keep the key on your server: never in a page.

## 2. Open a session on your server

\`\`\`http
POST ${site}/api/checkout/sessions
Authorization: Bearer <your key>
Content-Type: application/json

{"app": "<your app id>", "returnUrl": "<one of your return addresses>", "reference": "<your player's id, optional>"}
\`\`\`

The answer is \`201\` with \`session.id\`. Refusals carry a \`code\`: \`UNKNOWN_APP\` (404), \`WRONG_KEY\` (401), \`RETURN_NOT_ALLOWED\` (400), \`BAD_REFERENCE\` (400), \`CHECKOUT_OFF\` (503, on a server that cannot check a sale, such as mainnet for now).

## 3. Open the window from your page

The package is \`@kasor/checkout\` (MIT, no dependencies). It is not on npm yet: copy its two files into your app, side by side, as \`kasor-checkout.ts\` and \`protocol.ts\`:

- ${site}${PACKAGE_PATH}/index.ts
- ${site}${PACKAGE_PATH}/protocol.ts

\`\`\`ts
${pageCode(site)}
\`\`\`

Call \`openPackCheckout\` from the click itself: a popup opened later is blocked. A result's \`status\` is \`sold\`, \`kept\`, \`closed\` or \`failed\`, with the session's id when there is one. After a phone's redirect the promise never settles; your return page calls \`readCheckoutReturn()\` instead, which reads the result once and takes it out of the address. \`closed\` means the window closed before it said how the session ended: the player may have sold and then closed it, so ask your server about every result that names a session.

## 4. Check the result on your server

\`\`\`ts
${serverCode(site)}
\`\`\`

| Call | With your key | What it does |
|---|---|---|
| \`POST /api/checkout/sessions\` | yes | Opens a session. |
| \`GET /api/checkout/sessions/<id>/result\` | yes | The receipt, at any state. |
| \`POST /api/checkout/sessions/<id>/claim\` | yes | The receipt, once, for a sold session: \`ALREADY_CLAIMED\` (409) after that, \`NOT_SOLD\` (409) before. |
| \`GET /api/checkout/rips?app=<id>\` | yes | Every paid rip through your button, with its pack, Kasor's Pack Fee and your share. |

The receipt is version 1; fields are added, never renamed. Amounts are base units as strings: USDC has 6 decimals. Its fields: \`state\` (\`opened\`, \`paid\`, \`revealed\`, \`sold\`, \`kept\` or \`abandoned\`), \`reference\`, \`wallet\`, \`payment\` (\`pack\`, \`amount\`, \`signature\`), \`card\`, \`sale\` (\`amount\`, \`signature\`), \`depositToken\`, \`swap\` and \`claimedAt\`. A paid pack whose Card was neither sold nor kept is offered again the next time the player opens a checkout from your app.

## A deposit token other than USDC

If your app names a token, the window shows the sale in it at CoinGecko's on-chain price. On mainnet it then offers to swap the USDC into it, after checking that token's market: no market, failed safety checks, or a swap that would move its price more than 5% is refused, and the player keeps USDC. A swap the window made shows in the receipt's \`swap\` (\`signature\`, \`mint\`, \`amount\`, \`decimals\`), read from the chain. Token prices and checks: ${ATTRIBUTION.text} (${ATTRIBUTION.url}).

## Paying with a token

On mainnet, a player short of a pack's price pays the rest with a token they hold: the window shows CoinGecko's verdict on each one ("Can pay", "Thin market", "Can't pay") before the swap. On devnet the window shows the verdicts and marks the payment as mainnet only.

## Machine-readable index

${site}${LLMS_TXT}
`;
}

/** The site's llms.txt: what Kasor is for an agent, and where the checkout guide is. */
export function llmsTxt(site: string): string {
  return `# ${PRODUCT_NAME}

> ${PRODUCT_LINE}

## Docs

- [Pack checkout](${site}${DEVELOPERS_CHECKOUT_MD}): let your app's players deposit by ripping a pack. One package, two server calls.

## Try it

- [Demo app](${site}${CHECKOUT_DEMO}): a pretend perps app with the "Deposit with a pack" button, on devnet.
`;
}
