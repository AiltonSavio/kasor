import type { ComponentProps } from "react";
import type { FinishView } from "@/components/tokens/BattleFinish";
import type { RoomPanel } from "@/components/tokens/RoomLobby";
import type { BattleEnd, PlayPack, Terms } from "@/lib/games/rooms";
import { fixtureCards } from "../results/resultFixture";
import { roomFixture } from "./roomFixture";

type Panel = ComponentProps<typeof RoomPanel>;
const pack = { code: "eionepiece_25", name: "One Piece Calm Sea", price: "25000000" };
export const battleTerms: Terms = {
  mode: "battle",
  network: "devnet",
  version: 1,
  hash: "a".repeat(64),
  entry: pack.price,
  packs: [pack, pack],
};
const [luffy, sabo] = fixtureCards.map(({ address, fullName, image }) => ({
  address,
  name: fullName,
  image,
}));
/** The Mystery Pack Room moment each Battle moment starts from. */
const from: Record<string, string> = {
  choosing: "choosing",
  waiting: "waiting-private",
  invited: "invited",
  buying: "play-buying",
  "packs-bought": "play-assigning",
  "packs-late": "play-assigning",
  opening: "play-assigning",
  late: "play-assigning",
  "late-signing": "play-assigning",
  "late-tap": "play-assigning",
  "late-cards": "play-assigning",
  win: "play-finished",
  loss: "play-finished",
  tie: "play-finished",
  none: "play-finished",
  "none-waiting": "play-assigning",
  "win-one": "play-finished",
  "loss-one": "play-finished",
};
const ends: Record<string, BattleEnd> = {
  opening: { winner: 0, values: ["31000000", "22000000"] },
  "late-cards": { winner: 0, values: ["31000000", "22000000"] },
  win: { winner: 0, values: ["31000000", "22000000"] },
  loss: { winner: 1, values: ["22000000", "31000000"] },
  tie: { winner: "tie", values: ["25000000", "25000000"] },
  none: { winner: "none", values: ["31000000", null] },
  // Decided with no value for Ana, and her own Card is still on its way.
  "none-waiting": { winner: "none", values: [null, "22000000"] },
  // One Card never arrived: the winner has its Pack's price instead.
  "win-one": { winner: 0, values: ["31000000", "22000000"] },
  "loss-one": { winner: 1, values: ["22000000", "31000000"] },
};

/** What a Battle that is late offers its Player. `down` and `down-won` are the page while its room cannot be read. */
export const battleFinishes: Record<string, FinishView> = {
  late: {},
  "late-signing": { step: "values" },
  "late-tap": { step: "values", tap: true },
  "late-cards": { valued: true },
  down: { unread: true },
  "down-won": { ended: { title: "You won both Cards", text: "They are in your wallet." } },
};

/** Ana (Seat 0) and Wil in a Pack Battle, moment by moment. Ana looks at it. */
export function battleFixture(state: string): Panel | undefined {
  const base = Object.hasOwn(from, state) ? roomFixture(from[state]) : undefined;
  if (!base) return;
  const { room, play } = base.result;
  const now = base.fixedNow ?? 0;
  const packs = (state.startsWith("loss") ? [sabo, luffy] : [luffy, sabo]).map((card, i): PlayPack => {
    const order = `cc-${i + 1}`;
    const limit = now + (state === "packs-late" ? 100 : 190) * 60_000;
    if (state === "none" && i === 1) return { state: "compensated", seat: 1, order };
    if (state === "none-waiting" && i === 0) return { state: "paid", seat: 0, order, limit };
    if (state.endsWith("-one") && (state === "win-one") === (i === 1))
      return { state: "compensated", seat: i ? 1 : 0, order, card };
    if (Object.hasOwn(ends, state))
      return {
        state: state === "opening" || state === "late-cards" ? "opened" : "delivered",
        seat: i ? 1 : 0,
        order,
        card,
      };
    // One Pack is already open: the screen must not show it before the other.
    return { state: i ? "paid" : "opened", seat: i ? 1 : 0, order, limit, card: i ? undefined : card };
  });
  return {
    ...base,
    hold: state === "opening",
    result: {
      ...base.result,
      ...(base.result.terms ? { terms: battleTerms } : {}),
      ...(room ? { room: { ...room, terms: battleTerms } } : {}),
      ...(play
        ? {
            play: {
              ...play,
              proof: undefined,
              stage: play.stage === "assigning" ? "opening" : play.stage,
              packs: play.packs[0].state === "unpaid" ? play.packs : [packs[0], packs[1]],
              battle: ends[state],
            },
          }
        : {}),
    },
  };
}
