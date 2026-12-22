"use client";
import { useQuery } from "@tanstack/react-query";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import type { RoomPack } from "@/lib/games/rooms";
import { packFaceUrl } from "@/lib/packFace";
import { accentFor, categoryOf } from "@/lib/packs";
import { tokenSeal } from "@/lib/tokenMedallion";
import { FaceOff, type Identities, type Side } from "./Battle";
import "./roomOpening.css";

type Props = Omit<ComponentProps<typeof FaceOff>, "title"> & {
  /** The words below. While held, this Player's Card is in and their Pack has yet to burst. */
  children: (held: boolean) => ReactNode;
};
/** How long a Pack may wait for the 3D Packs, or for its Card's picture, before it opens without. */
const PATIENCE_MS = 6000;
/** The 3D Packs' code, asked for while the room is still buying them. */
export const loadRoomPacks = () => import("../rip3d/room-packs");
const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What is printed on a Pack: the same face the normal rip opens. */
function useFace(pack: RoomPack, mint: string, identities?: Identities) {
  const known = identities?.[mint];
  const { data, isPending } = useQuery({ ...mintIdentityRead(mint), enabled: !known });
  if (!known && isPending) return;
  const price = Number(pack.price) / 1_000_000;
  return JSON.stringify({
    accent: accentFor(price),
    face: { price, category: categoryOf(pack.code, pack.name).label, ...tokenSeal(known ?? data) },
  });
}

/**
 * Both Packs of a Mystery Pack Room opening: each shakes and bursts once its own Card is in, and the Card is there
 * face up. What the Player got is said after the burst, never before it.
 */
export function RoomOpening({ sides, packs, identities, still, children }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const arrived = sides.map(({ card }) => !!card);
  // A Card that was out before this Player came has nothing to play again.
  const [seen] = useState(() => arrived.map((is) => is && !!still));
  const [out, setOut] = useState(seen);
  const [scene, setScene] = useState<"loading" | "3d" | "flat" | "over">(
    seen.every(Boolean) ? "over" : "loading",
  );
  const waiting = arrived.some((is, i) => is && !out[i]);
  const ready = useRef([false, false]);
  const faces = [useFace(packs[0], sides[0].mint, identities), useFace(packs[1], sides[1].mint, identities)];
  const [near, far] = faces;
  const away = useRef([false, false]);
  away.current = sides.map(({ back }, i) => !!back || seen[i]);

  useEffect(() => {
    const giveUp = () => setScene((is) => (is === "loading" ? "flat" : is));
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return giveUp();
    if (!waiting) return;
    const timer = setTimeout(giveUp, PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const live3d = scene === "loading" || scene === "3d";
  useEffect(() => {
    const el = canvas.current;
    if (!live3d || !near || !far || !el) return;
    let live = true;
    let frame = 0;
    let stop = () => {};
    const flat = () => live && setScene("flat");
    (async () => {
      const mod = await loadRoomPacks();
      const printed = await Promise.all(
        [near, far].map(async (print) => {
          const { accent, face } = JSON.parse(print);
          return { accent, face: (await mod.loadTexture(await packFaceUrl(face))).texture };
        }),
      );
      if (!live) return;
      const renderer = mod.createRenderer(el);
      const room = new mod.RoomPacks(renderer, printed);
      const measure = () => {
        renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
        room.resize(innerWidth, innerHeight);
      };
      stop = () => {
        removeEventListener("resize", measure);
        el.removeEventListener("webglcontextlost", flat);
        room.dispose();
        renderer.dispose();
      };
      measure();
      addEventListener("resize", measure);
      el.addEventListener("webglcontextlost", flat);
      await room.warm();
      if (!live) return;
      setScene((is) => (is === "loading" ? "3d" : is));
      const burst = [false, false];
      const step = (now: number) => {
        const arts = root.current?.querySelectorAll(".face-art") ?? [];
        arts.forEach((art, i) => {
          const { left, top, width, height } = art.getBoundingClientRect();
          const tall = (width * 5) / 3;
          room.place(i, { left, top: top + (height - tall) / 2, width, height: tall });
          if (away.current[i]) room.leave(i);
          else if (ready.current[i]) room.open(i);
        });
        const packs = room.update(now);
        packs.forEach((pack, i) => {
          if (!pack.burst || burst[i]) return;
          burst[i] = true;
          setOut((was) => was.map((is, at) => is || at === i));
        });
        if (packs.every(({ gone }) => gone)) return setScene("over");
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    })().catch((error) => {
      console.error("room opening: the 3D Packs could not start", error);
      flat();
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      stop();
    };
  }, [live3d, near, far]);

  // A Pack opens once its Card's picture is there to be seen.
  const [first, second] = arrived;
  useEffect(() => {
    if (scene !== "3d") return;
    let live = true;
    [first, second].forEach((is, i) => {
      if (!is || ready.current[i]) return;
      const image = root.current
        ?.querySelectorAll(".face-side")
        [i]?.querySelector<HTMLImageElement>(".battle-slab img");
      void Promise.race([image?.decode().catch(() => undefined), later(PATIENCE_MS)]).then(() => {
        if (live) ready.current[i] = true;
      });
    });
    return () => {
      live = false;
    };
  }, [scene, first, second]);
  useEffect(() => {
    if (scene === "flat") setOut((was) => was.map((is, i) => is || [first, second][i]));
  }, [scene, first, second]);

  /** Its Pack stays shut until the 3D Packs can open it, and its value waits for the burst. */
  const shown = (side: Side, i: number): Side => ({
    ...side,
    card: scene === "loading" && !seen[i] ? undefined : side.card,
    value: out[i] ? side.value : undefined,
  });
  const stateOf = (i: number) =>
    seen[i] ? "seen" : out[i] ? "out" : arrived[i] && scene === "3d" ? "due" : "shut";
  const held = arrived[0] && !out[0];
  return (
    <div
      className="room-opening"
      data-near={stateOf(0)}
      data-far={stateOf(1)}
      data-scene={scene}
      data-held={held || undefined}
      ref={root}
    >
      <FaceOff sides={[shown(sides[0], 0), shown(sides[1], 1)]} {...{ packs, identities, still }} />
      {children(held)}
      {live3d && (
        <div className="room-opening-packs" aria-hidden="true">
          <canvas ref={canvas} />
        </div>
      )}
    </div>
  );
}
