"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { hexToRgb } from "@/lib/carousel";
import { NETWORK } from "@/lib/config";
import { noteOpening, roomRead, takeEntryBack, takeSeat } from "@/lib/data/rooms";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { explorerAddressUrl } from "@/lib/explorer";
import { entryAmount } from "@/lib/games/availability";
import { keptInvite } from "@/lib/games/invites";
import {
  type EntryError,
  gameName,
  type Mode,
  modeAt,
  type Play,
  type Reserve,
  type Room,
  type RoomError,
  type RoomResult,
} from "@/lib/games/rooms";
import { noteResultSeen } from "@/lib/games/seen";
import { markTestTraffic } from "@/lib/games/traffic";
import { formatShareDollars } from "@/lib/money";
import { accentFor } from "@/lib/packs";
import { againPath, gamesPath, resultPath, roomPath } from "@/lib/routes";
import { shareLink } from "@/lib/shareLink";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { ExplorerIconLink } from "../ExplorerLink";
import { InPlace } from "../InPlace";
import { LitLight } from "../LitLight";
import { SiteHeader } from "../SiteHeader";
import { SplitIcon } from "../SplitIcon";
import { ToastOf, useToast } from "../Toasts";
import { useWallet } from "../WalletContext";
import {
  BattleMark,
  BattleRefunds,
  BattleReveal,
  BattleRules,
  type FaceOff,
  Pouch,
  type Side,
} from "./Battle";
import { useBattleFinish } from "./BattleFinish";
import { MintLogo } from "./MintHeader";
import { loadRoomPacks, RoomOpening } from "./RoomOpening";
import { type PlayAction, Receipts, RoomPlay, RoomRefunds } from "./RoomPlay";
import "./games.css";
import "./room.css";
import "./roomLit.css";

const statuses = {
  changed: "Terms changed",
  expired: "Room expired",
  cancelled: "Room cancelled",
  full: "Room full",
  finished: "Room finished",
};
function endedStatus({ room, error }: RoomResult) {
  if (error === "TermsChanged") return statuses.changed;
  if (room?.state === "reserved" && !room.mine) return statuses.full;
  if (room?.state === "expired" || room?.state === "cancelled" || room?.state === "finished")
    return statuses[room.state];
}
type Notices = Partial<Record<RoomError, string>>;
const readNotices: Notices = {
  RoomsClosed: "Not open yet",
  RoomMissing: "Room not found",
  PackUnavailable: "This Pack is unavailable.",
  ResultPending: "This room has not finished yet.",
  NotYourRoom: "Only the two Players of this room can play it again.",
};
const payNotices: Notices & Record<EntryError, string> = {
  NotToken: "This address is not a token mint.",
  IdentityUnavailable: "Could not verify this token. Nothing was charged. Try again.",
  AlreadyReserved: "You already paid for a seat with these Packs. Open Games to return to it.",
  BadInvite: "This invitation is invalid. Ask for the original link.",
  RoomFull: "Someone else just took the last seat. Nothing was charged.",
  RoomChanged: "That seat was just taken. Nothing was charged. Try again.",
  Paying:
    "Another payment of yours is going through. Nothing more was charged. Wait a minute and look again.",
  HostPaying: "The other Player is paying right now. Try again in a few seconds.",
  Expired: "This room’s time is up. Nothing was charged.",
  Cancelled: "The other Player left. Nothing was charged.",
  RoomMissing: "Room not found",
  NotReserved: "This seat is not yours to pay for. Nothing was charged.",
  NotYourRoom: "Only this room’s two Players can do that.",
  WaitingForHost: "The other Player’s payment is still arriving. Try again in a few seconds.",
  EntryClosed: "This room no longer takes that payment. Nothing was charged.",
  EntrySent: "Your payment is already on its way.",
  EntryChanged: "The payment changed before it arrived. Nothing was charged. Try again.",
  EntryTooLate: "That took too long. Nothing was charged. Try again.",
  SeatChanged: "That seat is no longer free. Nothing was charged. Try again.",
  NotEnoughUsdc: "Your wallet does not have enough USDC for this Entry. Nothing was charged.",
  WouldFail: "The network would refuse this payment. Nothing was charged. Try again.",
  EntriesClosed: "Paying is closed right now. Nothing was charged.",
  RoomsClosed: "Paying is closed right now. Nothing was charged.",
  TermsChanged: "These Packs changed. Nothing was charged.",
  PoolCannotBackRoom:
    "Kasor cannot back a room at these prices right now. Nothing was charged. Try again later.",
};
type Seating = Reserve["kind"];
type Action = PlayAction | Seating | "review";
type PanelProps = {
  mint: string;
  code: string;
  wallet?: string;
  result: RoomResult;
  invite?: boolean;
  fixedNow?: number;
  pending?: Action;
  refreshFailed?: boolean;
  copied?: boolean;
  onAction?: (action: Action) => void;
  identities?: Record<string, { symbol: string; image?: string }>;
  /** The way to end a late Battle from this Player's own wallet. */
  finish?: React.ReactNode;
  /** Dev screens only: keep a Pack Battle on its two open Cards. */
  hold?: boolean;
};
type Detail = { mint: string; symbol: string };
function Seat({
  mint,
  player,
  wallet,
  identities,
  inspect,
  away,
}: Pick<PanelProps, "mint" | "wallet" | "identities"> & {
  player?: string;
  /** This Seat is held for a Player who has not taken it. */
  away?: boolean;
  inspect: (detail: Detail) => void;
}) {
  const fixture = identities?.[mint];
  const identity = useQuery({ ...mintIdentityRead(mint), enabled: !fixture, retry: 3 });
  // Until the token's name is read, its own address says which token it is.
  const { symbol = shortAddress(mint), image } = fixture ?? identity.data ?? {};
  return (
    <>
      <Button
        variant="quiet"
        className={away ? "room-mark room-away" : "room-mark"}
        aria-label={`Inspect ${symbol} mint`}
        aria-haspopup="dialog"
        onClick={() => inspect({ mint, symbol })}
      >
        <span className="room-disc">
          <MintLogo key={image} image={image} size={112} />
        </span>
      </Button>
      <div className="room-caption">
        {player && <strong title={player}>{player === wallet ? "You" : shortAddress(player)}</strong>}
        <bdi>{symbol}</bdi>
        {!player && symbol !== shortAddress(mint) && <span>{shortAddress(mint)}</span>}
        {away && <span>Not here yet</span>}
      </div>
    </>
  );
}

function OpenSeat({ named }: { named?: boolean }) {
  return (
    <>
      <span className="room-disc room-open">
        <svg
          width="50%"
          viewBox="0 0 32 32"
          role="img"
          aria-label="Open seat"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
        >
          <circle cx="16" cy="10" r="5" />
          <path d="M6 27v-2a10 8 0 0 1 20 0v2" strokeLinecap="round" />
        </svg>
      </span>
      {named && (
        <span className="room-caption" aria-hidden="true">
          Open seat
        </span>
      )}
    </>
  );
}

function Countdown({ cutoff, fixedNow }: { cutoff: number; fixedNow?: number }) {
  const [now, setNow] = useState(() => fixedNow ?? Date.now());
  useEffect(() => {
    if (fixedNow !== undefined || now >= cutoff) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, cutoff - now));
    return () => clearTimeout(timer);
  }, [now, cutoff, fixedNow]);
  const left = cutoff - (fixedNow ?? now);
  const amount = left >= 60000 ? `${Math.ceil(left / 60000)} min` : `${Math.ceil(left / 1000)} sec`;
  return (
    <div className="room-time" role="status" aria-atomic="true">
      <SplitIcon name="clock" size={18} />
      <time dateTime={new Date(cutoff).toISOString()}>{left <= 0 ? "Time is up" : `${amount} left`}</time>
    </div>
  );
}

/** The colour of a Pack's foil, for the light it gives. */
const foil = (pack: { price: string }) => hexToRgb(accentFor(Number(pack.price) / 1_000_000)).join(" ");
const dollars = (amount: string) => formatShareDollars(BigInt(amount)).replace(/\.00$/, "");
/** Each Player beside the Pack the pick gave them, this Player first. Nothing until both Packs have an owner. */
function roomSides(room: Room, play: Play, own: 0 | 1) {
  const side = (seat: 0 | 1) => {
    const index = play.packs.findIndex((p) => p.seat === seat);
    if (index < 0 || !room.seats[seat]) return;
    const { state, card } = play.packs[index];
    const { player, mint } = room.seats[seat];
    const pack = room.terms.packs[index];
    const back = state === "compensated" || state === "returned" ? pack.price : undefined;
    const face: Side = {
      seat,
      mint,
      who: seat === own ? "You" : shortAddress(player),
      card: back ? undefined : card,
      value: card?.cents === undefined ? undefined : String(card.cents * 10_000),
      back,
    };
    return { face, pack };
  };
  const near = side(own);
  const far = side(own ? 0 : 1);
  if (!near || !far || play.stage === "refunding" || play.stage === "refunded") return;
  return { sides: [near.face, far.face], packs: [near.pack, far.pack] } satisfies Pick<
    React.ComponentProps<typeof FaceOff>,
    "sides" | "packs"
  >;
}

export function RoomPanel({
  mint,
  code,
  wallet,
  result,
  invite,
  fixedNow,
  pending,
  refreshFailed,
  copied,
  onAction,
  identities,
  finish,
  hold,
}: PanelProps) {
  const { room, again } = result;
  const terms = room?.terms ?? result.terms;
  const mine = room?.mine;
  const changed = result.error === "TermsChanged";
  const [detail, inspect] = useState<Detail>();
  // Out before this Player came to the screen: the reveal is not played again.
  const [decided] = useState(!!result.play?.battle);
  const [shown] = useState(!!result.play?.packs.some((p) => p.card));
  const picking = terms?.mode === "room" && ["paying", "assigning"].includes(result.play?.stage ?? "");
  useEffect(() => {
    if (picking) void loadRoomPacks().catch(() => undefined);
  }, [picking]);
  if (!terms) return null;
  const state = room?.state;
  const found = room?.seats.findIndex((s) => s.player === wallet) ?? -1;
  const seat: 0 | 1 | undefined = found < 0 ? undefined : found ? 1 : 0;
  // A Seat is a Player's once their Entry is sent. From then on the game itself says where the room stands.
  const play = result.play;
  const started = !!play && (play.stage !== "entry" || play.entries[0] !== "due");
  const playing = room && play && seat !== undefined && started ? { room, seat, play } : undefined;
  const battle = terms.mode === "battle";
  const unpaid = !!mine && !playing;
  const ended = playing || unpaid ? undefined : endedStatus(result);
  const privateRoom = room?.kind === "private";
  const fresh = again
    ? againPath(again.you.mint, room?.code ?? code, again.id, terms.mode)
    : roomPath(mint, room?.code ?? code, undefined, terms.mode);
  // Whom this Player would join: the room's first Player, already paid.
  const host = room && !mine && (again || (privateRoom && invite)) ? room.seats[0] : undefined;
  const preview = !ended && !playing && (!room || unpaid || !!host);
  const own = playing?.seat;
  const near =
    preview && again
      ? again.you
      : preview
        ? { mint: host && room ? room.mint : mint }
        : room?.seats[own ?? 0];
  const other = preview ? host : room?.seats[own === 1 ? 0 : 1];
  const far = other ?? (ended ? undefined : again?.rival);
  const before = again && again.entry !== terms.entry ? again.entry : undefined;
  const packs = terms.packs.map((pack) => ({ ...pack, amount: dollars(pack.price) }));
  const selected = Number((packs.find((pack) => pack.code === code) ?? packs[0]).price) / 1_000_000;
  const accent = {
    "--split-accent": hexToRgb(accentFor(selected)).join(" "),
    "--pair-low": foil(terms.packs[0]),
    "--pair-high": foil(terms.packs[1]),
  } as React.CSSProperties;
  const seatProps = { wallet, identities, inspect };
  const paying = !!result.paying;
  const left = (play?.cutoff ?? room?.cutoff ?? 0) - (fixedNow ?? Date.now());
  const price = dollars(terms.entry).slice(1);
  /** One press that pays the Entry and takes the Seat. */
  const pay = (action: Seating, words: string, primary = true) => (
    <Button
      variant={primary ? "primary" : undefined}
      disabled={!!pending || !paying || (!!host && play?.entries[0] !== "paid")}
      pending={pending === action}
      onClick={() => onAction?.(action)}
    >
      {words}
    </Button>
  );
  if (playing?.play?.battle)
    return (
      <div className="page">
        <SiteHeader />
        <main className="games battle" aria-label={gameName.battle}>
          <BattleReveal
            room={playing.room}
            play={playing.play}
            end={playing.play.battle}
            seat={playing.seat}
            instant={decided}
            {...{ identities, hold }}
          />
          {finish}
          <Receipts room={playing.room} play={playing.play} />
        </main>
      </div>
    );
  const revealed = playing && !battle ? roomSides(playing.room, playing.play, playing.seat) : undefined;
  if (playing && revealed)
    return (
      <div className="page">
        <SiteHeader />
        <main
          className="games battle room-reveal"
          aria-label={gameName.room}
          style={
            {
              "--near-light": foil(revealed.packs[0]),
              "--far-light": foil(revealed.packs[1]),
            } as React.CSSProperties
          }
        >
          <RoomOpening {...revealed} identities={identities} still={shown}>
            {(held) => (
              <RoomPlay
                {...playing}
                now={fixedNow ?? Date.now()}
                pending={pending}
                held={held}
                onAction={onAction}
              />
            )}
          </RoomOpening>
        </main>
      </div>
    );
  // Whose token each Pack carries. In a Mystery Pack Room the pick may still swap the two.
  const sealOf = (i: number) => (i && far ? far.mint : (near?.mint ?? mint));
  const stage = playing?.play.stage;
  return (
    <div className="page">
      <SiteHeader />
      <main className="games room-lobby" aria-label={gameName[terms.mode]} style={accent}>
        <section
          className={battle ? "room-panel" : "room-panel room-lit"}
          data-game={terms.mode}
          data-opening={stage === "opening" || undefined}
          data-mixing={(!battle && (stage === "paying" || stage === "assigning")) || undefined}
          data-layout={playing ? "playing" : ended ? "ended" : preview ? "preview" : state}
        >
          {!battle && <LitLight />}
          {(preview || battle) && <h1>{gameName[terms.mode]}</h1>}
          <div className="room-table">
            <div className="room-felt" aria-hidden="true" />
            <div className="room-far">
              {far ? <Seat {...seatProps} {...far} away={!other} /> : <OpenSeat named={!battle} />}
            </div>
            {room && playing && state === "waiting" && (
              <Countdown cutoff={play?.cutoff ?? room.cutoff} fixedNow={fixedNow} />
            )}
            <div className="room-pair">
              {packs.map((pack, i) => (
                <div className="room-pack" key={i ? "second" : "first"}>
                  <div className="room-pouch">
                    <Pouch
                      pack={terms.packs[i]}
                      mint={sealOf(i)}
                      identities={identities}
                      sizes="(min-width: 900px) 140px, 80px"
                    />
                  </div>
                  <div className={preview && !battle ? "room-price" : "visually-hidden"}>
                    <strong>{pack.amount}</strong>
                    <span>{pack.name}</span>
                  </div>
                </div>
              ))}
              {battle ? (
                <BattleMark />
              ) : (
                <svg
                  className="room-shuffle"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.4-1.4 5-3.6M14 9.6C15.5 7.4 17 6 19 6h2m-3-3 3 3-3 3" />
                </svg>
              )}
            </div>
            <div className="room-near">
              {near ? <Seat {...seatProps} {...near} /> : <OpenSeat named={!battle} />}
            </div>
            {preview && !battle && (
              <div className="room-entry">
                <strong>Entry {entryAmount(terms.entry)}</strong>
                <span>
                  {before && `Last time ${formatShareDollars(BigInt(before)).slice(1)} · `}50% chance of
                  either Pack
                </span>
              </div>
            )}
          </div>
          <div className="room-side">
            {battle && preview && <BattleRules entry={entryAmount(terms.entry)} />}
            {state === "finished" ? (
              <div className="room-taken" role="status">
                <h2>{ended}</h2>
              </div>
            ) : (
              ended && (
                <InPlace because="screen" kind="warning">
                  {ended}
                </InPlace>
              )
            )}
            {playing && (
              <RoomPlay
                {...playing}
                now={fixedNow ?? Date.now()}
                share={privateRoom && (invite || !!again)}
                {...{ pending, copied, finish, onAction }}
              />
            )}
            {preview && (
              <p className="room-note">
                {!paying
                  ? "Paying is closed right now."
                  : host
                    ? play?.entries[0] === "paid"
                      ? `${shortAddress(host.player)} paid and is waiting for you${left > 0 ? `, ${Math.ceil(left / 60_000)} min left` : ""}.`
                      : `${shortAddress(host.player)}’s payment is still arriving.`
                    : "If nobody joins in 30 min, you are refunded."}
              </p>
            )}
            <ToastOf words={refreshFailed && "Could not refresh the seats. Trying again…"} />
            <div className="room-actions">
              {playing ? (
                stage === "refunded" && (
                  <Button variant="primary" href={fresh}>
                    Start a new room
                  </Button>
                )
              ) : state === "finished" && room ? (
                <Button
                  variant="primary"
                  href={resultPath(room.id, found < 0 ? undefined : found, terms.mode)}
                >
                  See the result
                </Button>
              ) : ended && (!changed || (room && !again)) ? (
                <Button variant="primary" href={fresh}>
                  {changed ? "Review current Packs" : "Start a new room"}
                </Button>
              ) : changed ? (
                <Button variant="primary" onClick={() => onAction?.("review")}>
                  Review current Packs
                </Button>
              ) : preview && again ? (
                <>
                  {pay("again", `Play again for ${price}`)}
                  {!room && pay("private", `Invite a friend for ${price}`, false)}
                </>
              ) : preview && host ? (
                pay("invite", `Join for ${price}`)
              ) : preview ? (
                <>
                  {pay("private", `Invite a friend for ${price}`)}
                  {pay("public", `Find a Player for ${price}`, false)}
                </>
              ) : (
                <>
                  <ToastOf
                    kind="warning"
                    words={
                      privateRoom
                        ? "Use the original invitation to join."
                        : "Public seats are matched automatically."
                    }
                  />
                  <Button href={fresh}>Start a new room</Button>
                </>
              )}
            </div>
            {preview &&
              (battle ? <BattleRefunds pack={terms.packs[0]} /> : <RoomRefunds packs={terms.packs} />)}
            {playing && privateRoom && state === "waiting" && !invite && !again && (
              <ToastOf kind="warning" words="Open the original invitation to share it again." />
            )}
          </div>
        </section>
        <Dialog
          open={!!detail}
          title={`${detail?.symbol ?? "Token"} mint`}
          onClose={() => inspect(undefined)}
        >
          {detail && (
            <div className="room-address">
              <code>{detail.mint}</code>
              <ExplorerIconLink
                name={`View ${detail.symbol}'s mint on the explorer`}
                title={detail.mint}
                href={explorerAddressUrl(detail.mint, "mainnet")}
              />
            </div>
          )}
        </Dialog>
      </main>
    </div>
  );
}

/** A room that is not on the screen yet, or cannot be read. A late Battle can still be finished from here. */
export function RoomUnread({
  mint,
  code,
  mode,
  why,
  checking,
  finish,
  onRetry,
}: {
  mint: string;
  code: string;
  mode: Mode;
  why: string;
  checking?: boolean;
  finish?: React.ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="page">
      <SiteHeader />
      <main className="games room-lobby">
        <Button variant="quiet" href={gamesPath(mint, code)}>
          ‹ Back to Games
        </Button>
        <h1>{gameName[mode]}</h1>
        {finish ||
          (checking ? (
            <p role="status">{why}</p>
          ) : (
            <>
              <InPlace because="screen">{why}</InPlace>
              <Button onClick={onRetry}>Try again</Button>
            </>
          ))}
      </main>
    </div>
  );
}

/** The token this wallet plays for in a room, or the one the room was made for. */
const mintOf = (room: Room, wallet?: string) =>
  room.seats.find((s) => s.player === wallet)?.mint ?? room.mint;

export function RoomLobby({ mint }: { mint: string }) {
  return NETWORK === "devnet" ? <Lobby mint={mint} /> : null;
}
function Lobby({ mint }: { mint: string }) {
  const params = useSearchParams();
  const code = params.get("pack") ?? "",
    id = params.get("id"),
    again = params.get("again"),
    mode = modeAt(params.get("mode"));
  const { wallet, openConnect, restoring } = useWallet();
  return (
    <LiveRoom
      key={JSON.stringify([mint, code, id, again, mode, wallet?.address])}
      {...{
        mint,
        code,
        id,
        mode,
        again: id === null ? again : null,
        wallet,
        openConnect,
        connecting: restoring,
      }}
    />
  );
}
function LiveRoom({
  mint,
  code,
  id,
  again,
  mode,
  wallet,
  openConnect,
  connecting,
}: {
  mint: string;
  code: string;
  id: string | null;
  again: string | null;
  mode: Mode;
  connecting: boolean;
} & Pick<ReturnType<typeof useWallet>, "wallet" | "openConnect">) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const client = useQueryClient();
  const options = roomRead(code, id, wallet?.address, again, mode);
  const query = useQuery(options);
  const [pending, setPending] = useState<Action>();
  const toast = useToast();
  const [changed, setChanged] = useState<RoomResult>();
  const [linked, setLinked] = useState("");
  const [copied, setCopied] = useState(false);
  // A cached wallet lookup can still point at a room the Player has since left.
  const restoring = id === null && !query.isFetchedAfterMount;
  const data = query.data?.room && id === null && (restoring || query.isError) ? undefined : query.data;
  const room = data?.room;
  const secret = linked || (room?.mine ? keptInvite(room.id) : "");
  useEffect(() => {
    markTestTraffic();
    function readFragment() {
      setLinked(location.hash.match(/^#invite=([a-f0-9]{32})$/)?.[1] ?? "");
    }
    readFragment();
    window.addEventListener("hashchange", readFragment);
    return () => window.removeEventListener("hashchange", readFragment);
  }, []);
  useEffect(() => {
    // A rematch keeps the address both Players share until it is full, then it is a room like any other.
    if (!room || (again && !(room.mine && room.state === "reserved"))) return;
    const source = room.kind === "private" ? mintOf(room, wallet?.address) : mint;
    if (id === null || source !== mint || (room.kind === "private" && code !== room.code)) {
      window.history.replaceState(
        null,
        "",
        roomPath(source, room.kind === "private" ? room.code : code, room.id, room.terms.mode) +
          (id ? location.hash : secret && `#invite=${secret}`),
      );
    }
  }, [room, mint, code, id, again, secret, wallet?.address]);
  const { play } = data ?? {};
  const finish = useBattleFinish({
    id: (room?.terms.mode ?? mode) === "battle" ? (room?.id ?? id ?? undefined) : undefined,
    wallet,
    // A room whose Cards are all out is over. One that cannot be read may be waiting for this Player.
    watch: query.isError || (play?.stage === "opening" && !play.packs.every((p) => p.state === "delivered")),
    unread: query.isError && !data?.room,
    onDone: () => void query.refetch(),
  });
  const over =
    room && (room.state === "finished" || ["finished", "refunded"].includes(play?.stage ?? ""))
      ? room.id
      : undefined;
  useEffect(() => {
    if (over) noteResultSeen(over);
  }, [over]);
  const openedRoom = room?.kind === "private" && !room.mine && !again ? room.id : undefined;
  useEffect(() => {
    if (openedRoom && secret && !connecting) noteOpening(openedRoom, secret, wallet?.address);
  }, [openedRoom, secret, connecting, wallet?.address]);
  async function act(action: Action) {
    if (pending) return;
    if (action === "review") {
      setChanged(undefined);
      void query.refetch();
      return;
    }
    if (!wallet) {
      openConnect();
      return;
    }
    setPending(action);
    try {
      if (action === "take-back") {
        if (!room) return;
        const { error } = await takeEntryBack(wallet, room.id);
        if (!active.current || wallet.isCurrent?.() === false) return;
        if (error) toast({ kind: "error", text: payNotices[error] });
        await query.refetch();
        return;
      }
      const rival = data?.again?.rival;
      if (action === "share" && room && (secret || rival)) {
        const path =
          data?.again && rival
            ? againPath(rival.mint, room.code, data.again.id, room.terms.mode)
            : `${roomPath(room.mint, room.code, room.id, room.terms.mode)}#invite=${secret}`;
        const url = new URL(path, location.origin).href;
        if ((await shareLink(gameName[room.terms.mode], url)) === "copied") setCopied(true);
        return;
      }
      const fresh = await client.fetchQuery(options);
      if (!active.current || wallet.isCurrent?.() === false) return;
      // Closed since this page was read: the screen now says why, and there is nothing to pay.
      if (!fresh.room && !fresh.terms) return;
      const terms = room?.terms ?? data?.terms;
      if (terms?.hash !== (fresh.room?.terms ?? fresh.terms)?.hash) {
        setChanged({ ...fresh, error: "TermsChanged" });
        return;
      }
      if (
        fresh.room?.id !== room?.id ||
        fresh.room?.mine?.index !== room?.mine?.index ||
        fresh.room?.state !== room?.state
      ) {
        toast({ kind: "warning", text: "The room changed. Check the seats and try again." });
        return;
      }
      if (!terms || action === "share") return;
      const seat = { mint: data?.again?.you.mint ?? mint, code, hash: terms.hash };
      const ask: Reserve | undefined =
        action === "again"
          ? data?.again && { ...seat, kind: action, again: data.again.id }
          : action === "invite"
            ? room && { ...seat, kind: action, id: room.id, secret, mint: room.mint, code: room.code }
            : { ...seat, kind: action, ...(terms.mode === "battle" ? { mode: terms.mode } : {}) };
      if (!ask) return;
      const taken = await takeSeat(wallet, ask);
      if (!active.current || wallet.isCurrent?.() === false) return;
      if ("error" in taken) {
        if (taken.error === "TermsChanged" && (taken.terms || room)) {
          setChanged({ error: "TermsChanged", terms: taken.terms, room, again: data?.again });
          return;
        }
        toast({ kind: "error", text: payNotices[taken.error] ?? "That did not go through. Try again." });
        await query.refetch();
        return;
      }
      if (action === "again") {
        await query.refetch();
        return;
      }
      // Paid already: a read that fails now is the next page's to try again, not a payment that failed.
      const read = await client
        .fetchQuery(roomRead(code, taken.id, wallet.address, null, terms.mode))
        .catch(() => undefined);
      const next = read?.room;
      if (!active.current || wallet.isCurrent?.() === false) return;
      void client.invalidateQueries({
        queryKey: roomRead(code, null, wallet.address, null, terms.mode).queryKey,
        refetchType: "none",
      });
      const fragment = taken.secret ? `#invite=${taken.secret}` : action === "invite" ? location.hash : "";
      const own = next?.kind === "private" ? next : undefined;
      window.history.replaceState(
        null,
        "",
        roomPath(own ? mintOf(own, wallet.address) : mint, own?.code ?? code, taken.id, terms.mode) +
          fragment,
      );
    } catch {
      if (active.current && wallet.isCurrent?.() !== false)
        toast({ kind: "error", text: "Could not finish that request. Check your wallet and try again." });
    } finally {
      setPending(undefined);
    }
  }
  if (again && !wallet && !connecting)
    return (
      <div className="page">
        <SiteHeader />
        <main className="games room-lobby">
          <h1>Play again</h1>
          <p>Connect the wallet you played with.</p>
          <Button variant="primary" onClick={openConnect}>
            Connect wallet
          </Button>
        </main>
      </div>
    );
  if (!data?.room && !data?.terms) {
    const refusal = query.data?.error && readNotices[query.data.error];
    const why = query.isPending || restoring ? "Checking rooms…" : (refusal ?? "Could not load the room.");
    return (
      <RoomUnread
        {...{ mint, code, mode, why, finish }}
        checking={query.isPending || restoring}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <RoomPanel
      {...{ mint, code, pending, copied }}
      wallet={wallet?.address}
      result={changed ?? data}
      refreshFailed={query.isError}
      invite={!!secret}
      onAction={act}
      finish={finish}
    />
  );
}
