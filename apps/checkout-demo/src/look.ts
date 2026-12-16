import type { CheckoutLook } from "@kasor/checkout";

/** The demo's switches, one per field of a look; the first option of each is Kasor's window without that field. */
export const SWITCHES = {
  colors: ["registered", "light"],
  packImage: ["kasor", "logo"],
  cardBack: ["plain", "logo"],
  ribbon: ["show", "hide"],
  reveal: ["rip", "review", "none"],
} as const;

export type Switches = { [K in keyof typeof SWITCHES]: (typeof SWITCHES)[K][number] };
export const SWITCH_NAMES = Object.keys(SWITCHES) as (keyof Switches)[];

/** The switches a page sent: anything unknown is its first option. */
export function readSwitches(raw: unknown): Switches {
  const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(
    SWITCH_NAMES.map((name) => {
      const options: readonly string[] = SWITCHES[name];
      const value = given[name];
      return [name, typeof value === "string" && options.includes(value) ? value : options[0]];
    }),
  ) as Switches;
}

/** Words and accent that both read against white. */
const LIGHT = { accent: "#5b3fd6", background: "#ffffff", text: "#15151d" };

/** The look this app opens a session with: its own settings, its own logo. */
export function lookOf(s: Switches, logo: string): CheckoutLook {
  return {
    ...(s.colors === "light" ? { colors: LIGHT } : {}),
    ...(s.packImage === "logo" ? { packImage: logo } : {}),
    ...(s.cardBack === "logo" ? { cardBack: logo } : {}),
    ...(s.ribbon === "hide" ? { ribbon: "hide" as const } : {}),
    ...(s.reveal === "rip" ? {} : { reveal: s.reveal }),
  };
}
