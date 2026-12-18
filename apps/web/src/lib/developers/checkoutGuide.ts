import { LOOK_VALUES, MAX_IMAGE_BYTES, MAX_IMAGE_SIDE, MIN_CONTRAST } from "@kasor/checkout";
import { PRODUCT_LINE, PRODUCT_NAME } from "@/lib/brand";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { CHECKOUT_DEMO, CREATOR_PAGES, DEVELOPERS_CHECKOUT_MD, LLMS_TXT, mintPath } from "@/lib/routes";
import { feeOf, PACK_FEE_BPS } from "@/server/checkout/fees";

/**
 * The site an app calls for the checkout: the one serving the guide, so a copy read from any host names that host. A
 * route passes its request's address, which stands in for the headers a test's Request cannot carry.
 */
export function siteOf(headers: Headers, url?: string): string {
  const host = headers.get("host") ?? (url ? new URL(url).host : "devnet.kasor.app");
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return `${local ? "http" : "https"}://${host}`;
}

/** The package's source, served by the site while it is not on npm: `PACKAGE_FILES` in `packageSource.ts`. */
export const PACKAGE_PATH = "/developers/checkout/package";

export const agentPrompt = (site: string) =>
  `Add Kasor's pack checkout to this app: fetch and follow ${site}${DEVELOPERS_CHECKOUT_MD}`;

const percentage = `${Number(feeOf(100_000_000n, PACK_FEE_BPS).share) / 1e6}%`;
const example = (Number(feeOf(25_000_000n, PACK_FEE_BPS).share) / 1e6).toFixed(2);
const basis = "of the Pack price, in two halves.";
const detail = `That's half of Kasor's Pack Fee on every Pack ripped through your button: half of it for the rip and half when its Card is sold, or $${example} on a $25 Pack whose Card is sold. Kasor pays it by hand from its record.`;

/** What the page says, once: the page draws it and the Markdown copy writes it out. */
export const GUIDE = {
  title: "Deposit with a Pack",
  lead: "A player opens a $25 Pack and pulls a graded Card. If they sell it for $31, they can deposit $31 in USDC in your app.",
  suits: "Apps that earn on what players do after they deposit: perps and games.",
  notSuits:
    "Apps that sell a fixed-price item. A player deposits what the Card sold for: often less than the Pack's price, sometimes more.",
  share: `${percentage} ${basis} ${detail}`,
  shareShown: { percentage, basis, detail },
  /** The worked figures under who it suits and who it does not. */
  suitsSum: { from: ["Pack", "$25"], sign: "→", to: ["Example deposit", "$31"] },
  notSuitsSum: { from: ["Fixed price", "$25"], sign: "≠", to: ["Card sale", "$18"] },
  devnet: "Devnet only for now: test money with no value.",
} as const;

export const pageCode = (site: string) => `import {
  openPackCheckout,
  readCheckoutReturn,
} from "./kasor-checkout";

// Your own server's two routes (next step).
const post = (path, body) =>
  fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  }).then((r) => r.json());

button.onclick = async () => {
  const result = await openPackCheckout({
    kasorUrl: "${site}",
    session: () => post("/api/kasor-session").then((j) => j.id),
  });
  await post("/api/kasor-credit", result);
};

// A phone comes back here, to the return address, instead.
const returned = readCheckoutReturn();
if (returned) post("/api/kasor-credit", returned);`;

export const serverCode = (site: string) => `import { readFileSync } from "node:fs";

const kasor = async (path, body) => {
  const r = await fetch(
    \`${site}/api/checkout/sessions\${path}\`,
    {
      method: "POST",
      headers: {
        authorization: \`Bearer \${KASOR_KEY}\`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  return { ok: r.ok, body: await r.json() };
};

// A still PNG, WebP or JPEG: at most 64 KiB, 1024 px a side.
const LOGO = \`data:image/png;base64,\${readFileSync(
  "logo.png",
).toString("base64")}\`;

// POST /api/kasor-session, for the signed-in player.
async function kasorSession(player) {
  const { ok, body } = await kasor("", {
    app: "your-app",
    returnUrl: "https://your.app/deposit",
    reference: player.id,
    // How Kasor's window looks: leave out any field.
    look: {
      // Any of accent, background, text; else as registered.
      colors: { accent: "#7c5cff" },
      packImage: LOGO, // the Pack's mark; else Kasor's seal
      cardBack: LOGO, // the Card's back; else a plain circle
      ribbon: "show", // or "hide"
      reveal: "rip", // or "review", or "none"
    },
  });
  if (!ok) throw new Error(body.code);
  return { id: body.session.id };
}

// POST /api/kasor-credit: the result is a hint, the claim
// is the proof. It answers 200 once, for a sale Kasor read
// from the chain; else 409 NOT_SOLD or ALREADY_CLAIMED.
async function kasorCredit(result) {
  if (!result.session) return { credited: "0" };
  const { ok, body } = await kasor(
    \`/\${result.session}/claim\`,
    {},
  );
  if (!ok) return { credited: "0", code: body.code };
  if (body.receipt.swapUnverified)
    return { credited: "0", swapUnverified: true };
  const { reference, wallet, sale, deposit } = body.receipt;
  // Ask for a deposit. Credit only what your app receives.
  return { credited: "0", reference, wallet, sale, deposit };
}`;

const values = (field: keyof typeof LOOK_VALUES) => LOOK_VALUES[field].map((v) => `\`"${v}"\``).join(", ");

/** Every field of a look: what it changes, what it takes, and the window without it. */
export const LOOK_ROWS = [
  {
    field: "colors",
    does: `The window's \`accent\`, \`background\` and \`text\`. The words need ${MIN_CONTRAST}:1 against the background, and so does the accent, which fills Sell under words in the background colour.`,
    takes: "Any of the three, as `#rrggbb`",
    without: "Your registration's colours",
  },
  {
    field: "packImage",
    does: "The Pack's main mark, with your app's name above it.",
    takes: "An image",
    without: "Kasor's seal",
  },
  {
    field: "cardBack",
    does: "The picture in the circle on the Card's back as it turns.",
    takes: "An image",
    without: "A plain circle",
  },
  {
    field: "ribbon",
    does: "The band that winds round the Card in the rip.",
    takes: values("ribbon"),
    without: '`"show"`',
  },
  {
    field: "reveal",
    does: "What plays between the payment and the Card: the rip, a short review of the Card with its grade first, or nothing.",
    takes: values("reveal"),
    without: '`"rip"`',
  },
] as const;

/** Each field's default in one sentence, for llms.txt. */
function lookDefaults(): string {
  return `Each field it leaves out keeps its default: ${LOOK_ROWS.map((row) => `\`${row.field}\`: ${row.without}`).join("; ")}.`;
}

/** The look's fields as a Markdown table. */
export function lookTable(): string {
  const rows = LOOK_ROWS.map((row) => `| \`${row.field}\` | ${row.does} | ${row.takes} | ${row.without} |`);
  return ["| Field | What it changes | Takes | Without it |", "|---|---|---|---|", ...rows].join("\n");
}

const deploymentRetry =
  "During a deployment, HTTP 503 with code ORIGIN_HELD means the request never reached checkout. Wait at least Retry-After seconds (normally 3), add a little jitter and retry the same request. With ORIGIN_UNREACHABLE the outcome is unknown. Retry reads only and reconcile any write before repeating it.";

/** The whole guide as Markdown: `checkout.md` for coding agents, and the source of llms.txt. */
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
6. In this example Ana keeps the 32.30 USDC without swapping it. Ask her for your usual deposit, suggesting the receipt's amount, and credit only what your deposit brings.

## 1. Get an app id and a key

Kasor registers apps by hand. Send Kasor:

- your app's name and an id (2 to 40 lowercase letters, digits or dashes);
- the return addresses your players come back to (https; http only on localhost);
- your colours: accent, background and text, as \`#rrggbb\`;
- the packs to offer;
- the token your deposits are in, if not USDC (its mint address).

You get your app id and a server key, shown once. Keep the key on your server: never in a page.

## How the window looks

Your server sets it in code, in \`look\` when it opens a session; the session keeps it until it ends, on a phone's redirect and on a return visit too. Leave out a field, or the whole \`look\`, and the window keeps Kasor's own for it.

${lookTable()}

An image is a data URL of a still PNG, WebP or JPEG (\`data:image/png;base64,...\`) of at most ${MAX_IMAGE_BYTES / 1024} KiB and ${MAX_IMAGE_SIDE} by ${MAX_IMAGE_SIDE} pixels; Kasor reads its size from its own bytes. With \`reveal\` set to \`"review"\` or \`"none"\`, the Card's screen still shows its name, grade and sale price before the player can sell. The window's header always names your app, and its foot says Kasor sells the packs.

\`readLook(look)\` in the package runs the same checks before you send it, apart from colours you leave to your registration.

## 2. Open a session on your server

\`\`\`http
POST ${site}/api/checkout/sessions
Authorization: Bearer <your key>
Content-Type: application/json

{"app": "<your app id>", "returnUrl": "<one of your return addresses>", "reference": "<your player's id, optional>", "look": {"reveal": "review"}}
\`\`\`

\`look\` is optional: see "How the window looks". The request is at most 192 KiB.

The answer is \`201\` with \`session.id\`. Refusals carry a \`code\`: \`UNKNOWN_APP\` (404), \`WRONG_KEY\` (401), \`RETURN_NOT_ALLOWED\` (400), \`BAD_REFERENCE\` (400), \`BAD_LOOK\` (400, its \`error\` names the field and what it takes), \`TOO_LARGE\` (413), \`CHECKOUT_OFF\` (503, on a server that cannot check a sale, such as mainnet for now).

${deploymentRetry}

## 3. Open the window from your page

The package is \`@kasor/checkout\` (MIT, no dependencies). It is not on npm yet: save its two files side by side in your app, \`index.ts\` as \`kasor-checkout.ts\` and \`protocol.ts\` as it is (the first imports \`./protocol\`):

- ${site}${PACKAGE_PATH}/index.ts
- ${site}${PACKAGE_PATH}/protocol.ts

They are TypeScript, so your page's bundler builds them in (Vite, Next.js, esbuild or Bun; without one, \`npx esbuild page.ts --bundle --format=esm --outfile=page.js\`).

\`\`\`ts
${pageCode(site)}
\`\`\`

Call \`openPackCheckout\` from the click itself: a popup opened later is blocked. On a phone it moves the page to Kasor's window, and back to your return address after. A result's \`status\` is \`sold\`, \`kept\`, \`closed\` or \`failed\`, with the session's id when there is one. After a phone's redirect the promise never settles; your return page calls \`readCheckoutReturn()\` instead, which reads the result once and takes it out of the address. \`closed\` means the window closed before it said how the session ended: the player may have sold and then closed it, so ask your server about every result that names a session.

## 4. Your server's two routes

The page above calls two routes of your own server. One opens a session with your key; the other checks a result by claiming its session, and tells your app when to ask for a deposit. Mount the two functions below as \`POST /api/kasor-session\` (answers \`{ id }\` for your signed-in player) and \`POST /api/kasor-credit\` (takes the result as its JSON body) in whatever framework your server uses; keep your key in its environment, never in the page:

\`\`\`ts
${serverCode(site)}
\`\`\`

A refusal's body carries \`code\` and \`error\`, and a claim refused with \`NOT_SOLD\` or \`ALREADY_CLAIMED\` carries the \`receipt\` too. \`reference\` is text of at most 128 characters; Kasor gives it back in the receipt, so you can match a deposit to the player it names. \`returnUrl\` must be one of your registered return addresses exactly, trailing slash included: it is where a phone comes back, so serve the page that calls \`readCheckoutReturn()\` there.

| Call | With your key | What it does |
|---|---|---|
| \`POST /api/checkout/sessions\` | yes | Opens a session. |
| \`GET /api/checkout/sessions/<id>/result\` | yes | The receipt, at any state. |
| \`POST /api/checkout/sessions/<id>/claim\` | yes | The receipt, once, for a sold session: \`ALREADY_CLAIMED\` (409) after that, \`NOT_SOLD\` (409) before. |
| \`GET /api/checkout/rips?app=<id>\` | yes | Every paid and delivered Pack through your button, with Kasor's Pack Fee and your share. Refunded Packs earn nothing. |

Do not credit a receipt with \`swapUnverified: true\`. The swap landed, but Kasor could not verify what it paid. Even a successful claim with a \`sale.amount\` records the original USDC sale, not the player’s current balance. A missing \`deposit\` does not mean the player kept the USDC.

The receipt is version 1; fields are added, never renamed. Amounts are base units as strings: USDC has 6 decimals. Its fields: \`state\` (\`opened\`, \`paid\`, \`revealed\`, \`sold\`, \`kept\` or \`abandoned\`), \`reference\`, \`wallet\`, \`payment\` (\`pack\`, \`amount\`, \`signature\`), \`card\`, \`sale\` (\`amount\`, \`signature\`), \`depositToken\`, \`swap\` and \`claimedAt\`. A paid pack whose Card was neither sold nor kept is offered again the next time the player opens a checkout from your app.

## A deposit token other than USDC

The popup and redirect return the sale in \`amount\` (USDC base units) and the token in \`deposit\` (\`mint\`, \`amount\` in token base units, \`decimals\`). The receipt includes this same deposit. Devnet records the CoinGecko conversion as \`rehearsedSwap\` with \`rehearsed: true\`. Only the USDC sale moved on chain. Never credit a real balance from the window or a rehearsal.

If your app names a token, the window shows the sale in it at CoinGecko's on-chain price. Sell and deposit starts the swap after checking the token's market. No market, failed safety checks, or a swap that would move its price more than 5% is refused, and the player keeps USDC. A swap the window made shows in the receipt's \`swap\` (\`signature\`, \`mint\`, \`amount\`, \`decimals\`), read from the chain. Token prices and checks: ${ATTRIBUTION.text} (${ATTRIBUTION.url}).

## Paying with a token

On mainnet, a player short of a pack's price pays the rest with a token they hold: the window shows CoinGecko's verdict on each one ("Can pay", "Thin market", "Can't pay") before the swap. On devnet, the wallet must hold enough USDC to pay for the Pack.

## Link to a token’s Packs

${tokenLinks(site)}

## Machine-readable index

${site}${LLMS_TXT}
`;
}

function tokenLinks(site: string) {
  return `Use \`${site}${mintPath("MINT")}\` with the full Solana mint address in place of MINT. Add \`?pack=pokemon_25\` to select a Pack. This public link opens the token’s Packs without creating an App checkout.`;
}

/** The site's llms.txt: what Kasor is for an agent, and where the checkout guide is. */
export function llmsTxt(site: string): string {
  return `# ${PRODUCT_NAME}

> ${PRODUCT_LINE}

## Docs

- [Pack checkout](${site}${DEVELOPERS_CHECKOUT_MD}): let your app's players deposit by ripping a pack. One package, two server calls. Your server sets how the window looks in code: its colours, any image as the Pack's mark and the Card's back, the ribbon, and what plays after payment (the rip, a review or nothing). ${lookDefaults()} Your share is ${GUIDE.share} Token prices and checks: ${ATTRIBUTION.text} (${ATTRIBUTION.url}).

${deploymentRetry}

## Token pages

${tokenLinks(site)}

## Try it

- [Demo app](${site}${CHECKOUT_DEMO}): a pretend perps app with the "Deposit with a pack" button, on devnet.
- [Your communities](${site}${CREATOR_PAGES}) — Set up a token community with the wallet that controls the token, edit its Pack page and track sales.
`;
}
