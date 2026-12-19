/** The platforms a Community channel lives on (docs/adr/0023). */
export type Platform = "telegram" | "discord";
export const PLATFORMS: readonly Platform[] = ["telegram", "discord"];

/**
 * One bot per network, and the site its buttons and incoming addresses belong to. Everything here is public: the
 * tokens are origin secrets (`settings.ts`), and the Telegram webhook secret is derived (`telegramWebhookSecret`).
 */
export const BOTS = {
  devnet: {
    site: "https://beta.kasor.app",
    telegram: { username: "kasor_beta_bot" },
    discord: {
      applicationId: "1583512941519704208",
      publicKey: "4108c5f07f46311be57cbb7f0a4853b8e476c39cfadc5ca2af4a35448c127e9e",
    },
  },
  mainnet: {
    site: "https://kasor.app",
    telegram: { username: "kasor_app_bot" },
    discord: {
      applicationId: "1583512407257518134",
      publicKey: "0bca0e6ea6ea46fd0ec4eee42e34860c9e417e8770d805a028b99831cb96a3e9",
    },
  },
} as const;

export type BotNetwork = keyof typeof BOTS;

/** Where a platform calls in on a network's site. */
export const hookUrl = (network: BotNetwork, platform: Platform) =>
  `${BOTS[network].site}/api/hooks/${platform}`;

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The secret Telegram sends with every call, derived from one value of the Worker's and origin's shared secret, so
 * the two never hold copies that can drift. During a rotation ("a,b") the Worker accepts the value from either; the
 * origin registers the first at every live start, so a rotation reaches Telegram when the origin restarts with it.
 */
export async function telegramWebhookSecret(sharedSecret: string, network: BotNetwork): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(sharedSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(`telegram-webhook:${network}`)));
}

/** The values of the shared secret, as `ORIGIN_SHARED_SECRET` lists them during a rotation. */
export const sharedSecrets = (setting: string | undefined) =>
  (setting ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
