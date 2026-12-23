"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { notFound, useSearchParams } from "next/navigation";
import { use, useEffect, useState } from "react";
import { BattleFinish } from "@/components/tokens/BattleFinish";
import { Games } from "@/components/tokens/Games";
import { MintStore } from "@/components/tokens/MintStore";
import { RoomPanel, RoomUnread } from "@/components/tokens/RoomLobby";
import { NETWORK } from "@/lib/config";
import { newDataClient } from "@/lib/data/client";
import { type ModePolicy, modePolicy } from "@/lib/games/availability";
import { layouts } from "@/lib/tokenPack/community";
import { answerFetch } from "../../fixtureFetch";
import { checkoutBonk, gamesAnswer } from "../../screens/[name]/fixtureReads";
import { battleFinishes, battleFixture } from "../battleFixture";
import { roomFixture } from "../roomFixture";

/** Moments shown one after another, to watch what moves between them. */
const replays: Record<string, (() => ReturnType<typeof roomFixture>)[]> = {
  "room-reveal": ["play-buying", "play-assigning", "play-opening", "play-finished"].map(
    (moment) => () => roomFixture(moment),
  ),
  "room-battle-reveal": ["packs-bought", "win"].map((moment) => () => battleFixture(moment)),
  "room-battle-reveal-loss": ["packs-bought", "loss"].map((moment) => () => battleFixture(moment)),
  "room-battle-reveal-tie": ["packs-bought", "tie"].map((moment) => () => battleFixture(moment)),
};

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const { state } = use(params);
  const pack = useSearchParams().get("pack") ?? "eionepiece_25";
  const openRoom = {
    state: "available",
    href: `/dev/games/room-choosing?pack=${encodeURIComponent(pack)}`,
  } as const;
  const policies: Record<string, ModePolicy> = {
    cheaper: { ...modePolicy, room: openRoom },
    room: { ...modePolicy, room: openRoom },
    battle: {
      ...modePolicy,
      room: openRoom,
      battle: { state: "available", href: "/dev/games/room-battle-choosing" },
    },
    waiting: { ...modePolicy, room: { state: "waiting" } },
    stale: modePolicy,
    failed: modePolicy,
    empty: modePolicy,
    changed: modePolicy,
    full: { ...modePolicy, split: "full" },
    expired: { ...modePolicy, room: { state: "expired" } },
  };

  const [moment, next] = useState(0);
  const replay = Object.hasOwn(replays, state) ? replays[state] : undefined;
  useEffect(() => {
    if (!replay || moment === replay.length - 1) return;
    const timer = setTimeout(() => next(moment + 1), 4000);
    return () => clearTimeout(timer);
  }, [replay, moment]);
  const lobby = replay
    ? replay[moment]()
    : state.startsWith("room-battle-")
      ? battleFixture(state.slice(12))
      : state.startsWith("room-")
        ? roomFixture(state.slice(5))
        : undefined;
  const battle = state.slice(12);
  const offer =
    state.startsWith("room-battle-") && Object.hasOwn(battleFinishes, battle)
      ? battleFinishes[battle]
      : undefined;
  const layout = layouts.find((l) => l.toLowerCase() === state);
  const entry = !!layout || state === "automatic";
  if (
    process.env.NODE_ENV === "production" ||
    NETWORK !== "devnet" ||
    (!lobby && !offer && !entry && !Object.hasOwn(policies, state))
  )
    notFound();
  const [client] = useState(newDataClient);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("pack")) {
      url.searchParams.set("pack", state === "changed" ? "onepiece_50" : "eionepiece_25");
      window.history.replaceState(null, "", url);
    }
    const stop = answerFetch((url) => gamesAnswer(state, layout, url));
    setReady(true);
    return stop;
  }, [state, layout]);
  if (!ready) return null;
  return (
    <QueryClientProvider client={client}>
      {lobby ? (
        <RoomPanel {...lobby} finish={offer && <BattleFinish {...offer} />} />
      ) : offer ? (
        <RoomUnread
          mint={checkoutBonk.mint}
          code={pack}
          mode="battle"
          why="Could not load the room."
          finish={<BattleFinish {...offer} />}
        />
      ) : entry ? (
        <MintStore mint={checkoutBonk.mint} />
      ) : (
        <Games
          mint={checkoutBonk.mint}
          fixture={{ policy: policies[state], stale: state === "stale", ages: false }}
        />
      )}
    </QueryClientProvider>
  );
}
