import { botRegistration } from "./register";
import { originBotSettings } from "./settings";
import { botTransport } from "./transport";

/** The first registration waits until the origin listens: Discord tests its address while it is being set. */
const FIRST_MS = 15_000;
const EVERY_MS = 60_000;

/**
 * Registers the bots' addresses on the enabled live origin, at start and every minute after, so a deploy that
 * switches a bot on takes effect without a restart. Elsewhere (no `BOTS_FILE`) it does nothing. Returns its stop.
 */
export function startBots(): (() => void) | undefined {
  const network = process.env.NEXT_PUBLIC_NETWORK;
  if (!process.env.BOTS_FILE || (network !== "devnet" && network !== "mainnet")) return undefined;
  const settings = originBotSettings();
  const transport = botTransport({ settings, network });
  const registration = botRegistration({
    settings,
    transport,
    network,
    sharedSecret: process.env.ORIGIN_SHARED_SECRET,
  });
  let running = false;
  const turn = () => {
    if (running) return;
    running = true;
    void registration
      .sync()
      .catch(() => console.error(JSON.stringify({ msg: "bot-registration-failed" })))
      .finally(() => {
        running = false;
      });
  };
  const first = setTimeout(turn, FIRST_MS);
  const every = setInterval(turn, EVERY_MS);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
