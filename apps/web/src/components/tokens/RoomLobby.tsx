"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { hexToRgb } from "@/lib/carousel";
import { NETWORK } from "@/lib/config";
import { noteOpening, roomAction, roomEntry, roomRead } from "@/lib/data/rooms";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { explorerAddressUrl } from "@/lib/explorer";
import { entryAmount } from "@/lib/games/availability";
import type { EntryError, Room, RoomResult } from "@/lib/games/rooms";
import { firstOpening, markTestTraffic } from "@/lib/games/traffic";
import { formatShareDollars } from "@/lib/money";
import { accentFor, categoryOf } from "@/lib/packs";
import { againPath, gamesPath, resultPath, roomPath } from "@/lib/routes";
import { shareLink } from "@/lib/shareLink";
import { Button } from "../Button";
import { CardImage } from "../CardImage";
import { Dialog } from "../Dialog";
import { ExplorerIconLink } from "../ExplorerLink";
import { InPlace } from "../InPlace";
import { PackArt } from "../PackArt";
import { SiteHeader } from "../SiteHeader";
import { SplitIcon } from "../SplitIcon";
import { ToastOf, useToast } from "../Toasts";
import { useWallet } from "../WalletContext";
import { BattleMark, BattleReveal, BattleRules } from "./Battle";
import { MintLogo } from "./MintHeader";
import { type PlayAction, Receipts, RoomPlay } from "./RoomPlay";
import "./games.css";
import "./room.css";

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
type Notices = Partial<Record<NonNullable<RoomResult["error"]>, string>>;
const actionNotices: Notices = {
  NotToken: "This address is not a token mint.",
  IdentityUnavailable: "Could not verify this token. Try again.",
  StaleReservation: "You already left this seat. Start again to reserve a new one.",
  AlreadyReserved: "You already have a seat for these Packs. Open Games to return to it.",
  BadInvite: "This invitation is invalid. Ask for the original link.",
};
const readNotices: Notices = {
  RoomsClosed: "Not open yet",
  RoomMissing: "Room not found",
  PackUnavailable: "This Pack is unavailable.",
  ResultPending: "This room has not finished yet.",
  NotYourRoom: "Only the two Players of this room can play it again.",
};
const entryNotices: Record<EntryError, string> = {
  RoomMissing: "Room not found",
  NotReserved: "Both seats must be taken before anyone pays.",
  NotYourRoom: "Only this room’s two Players can pay.",
  WaitingForHost: "The other Player pays first.",
  EntryClosed: "This room no longer takes that payment. Nothing was charged.",
  EntrySent: "Your payment is already on its way.",
  EntryChanged: "The payment changed before it arrived. Nothing was charged. Try again.",
  EntryTooLate: "That took more than two minutes. Nothing was charged. Try again.",
  SeatChanged: "The other Player left. Nothing was charged.",
  EntriesClosed: "Paying is closed right now. Nothing was charged.",
  PoolCannotBackRoom:
    "Kasor cannot back a room at these prices right now. Nothing was charged. Try again later.",
};
type Action = PlayAction | "again" | "private" | "public" | "invite" | "leave" | "review" | "share";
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
  /** Dev screens only: keep a Pack Battle on its two open Cards. */
  hold?: boolean;
};
const gameName = { room: "Mystery Pack Rooms", battle: "Pack Battle" };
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

function OpenSeat() {
  return (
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
  hold,
}: PanelProps) {
  const { room, again } = result;
  const terms = room?.terms ?? result.terms;
  const mine = room?.mine;
  const changed = result.error === "TermsChanged";
  const [detail, inspect] = useState<Detail>();
  // Decided before this Player came to the screen: the reveal is not played again.
  const [decided] = useState(!!result.play?.battle);
  if (!terms) return null;
  const state = room?.state;
  const seat = room?.seats.findIndex((s) => s.player === wallet) ?? -1;
  // From the first Entry on, the game itself says where the room stands, not its reservation.
  const started = !!result.play && (result.play.stage !== "entry" || result.play.entries[0] === "sent");
  const playing =
    room?.seats.length === 2 &&
    (seat === 0 || seat === 1) &&
    (started || (state === "reserved" && !!result.paying))
      ? { room, seat, play: result.play }
      : undefined;
  const battle = terms.mode === "battle";
  // A Battle shows no Card before both are out.
  const cards = battle ? undefined : playing?.play?.packs;
  const ended = playing ? undefined : endedStatus(result);
  const privateRoom = room?.kind === "private";
  const fresh = again
    ? againPath(again.you.mint, room?.code ?? code, again.id)
    : roomPath(mint, room?.code ?? code);
  const preview = !ended && (!room || (!mine && (again || (privateRoom && invite))));
  const own = playing?.seat ?? mine?.index;
  const near =
    preview && again ? again.you : preview ? { mint: privateRoom ? room.mint : mint } : room?.seats[own ?? 0];
  const other = room?.seats[preview || own === 1 ? 0 : 1];
  const far = other ?? (ended ? undefined : again?.rival);
  const before = again && again.entry !== terms.entry ? again.entry : undefined;
  const packs = terms.packs.map((pack) => ({
    ...pack,
    price: Number(pack.price) / 1_000_000,
    amount: formatShareDollars(BigInt(pack.price)).replace(/\.00$/, ""),
    category: categoryOf(pack.code, pack.name),
  }));
  const selected = packs.find((pack) => pack.code === code) ?? packs[0];
  const accent = { "--split-accent": hexToRgb(accentFor(selected.price)).join(" ") } as React.CSSProperties;
  const seatProps = { wallet, identities, inspect };
  if (playing?.play?.battle)
    return (
      <div className="page">
        <SiteHeader />
        <main className="games battle" aria-label={gameName.battle}>
          <BattleReveal
            room={playing.room}
            play={playing.play}
            end={playing.play.battle}
            seat={playing.seat ? 1 : 0}
            instant={decided}
            {...{ identities, hold }}
          />
          <Receipts room={playing.room} play={playing.play} />
        </main>
      </div>
    );
  return (
    <div className="page">
      <SiteHeader />
      <main className="games room-lobby" aria-label={gameName[terms.mode]} style={accent}>
        <section
          className="room-panel"
          data-game={terms.mode}
          data-opening={playing?.play?.stage === "opening" || undefined}
          data-layout={playing ? "playing" : ended ? "ended" : preview ? "preview" : state}
        >
          {(preview || battle) && <h1>{gameName[terms.mode]}</h1>}
          <div className="room-table">
            <div className="room-felt" aria-hidden="true" />
            <div className="room-far">
              {far ? <Seat {...seatProps} {...far} away={!other} /> : <OpenSeat />}
            </div>
            {room && !ended && !preview && state === "waiting" && (
              <Countdown cutoff={room.cutoff} fixedNow={fixedNow} />
            )}
            <div className="room-pair">
              {packs.map((pack, i) => (
                <div className="room-pack" key={i ? "second" : "first"}>
                  <div className={cards?.[i].card ? "room-pouch room-card" : "room-pouch"}>
                    {cards?.[i].card ? (
                      <CardImage
                        card={cards[i].card.address}
                        url={cards[i].card.image}
                        name={cards[i].card.name ?? "Card"}
                      />
                    ) : (
                      <PackArt
                        pack={pack}
                        accent={accentFor(pack.price)}
                        sizes="(min-width: 900px) 140px, 80px"
                      />
                    )}
                  </div>
                  {playing && cards?.[i].seat !== undefined && (
                    <span className="room-owner">
                      {cards[i].seat === playing.seat
                        ? "Yours"
                        : shortAddress(playing.room.seats[cards[i].seat ?? 0].player)}
                    </span>
                  )}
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
            <div className="room-near">{near ? <Seat {...seatProps} {...near} /> : <OpenSeat />}</div>
            {!battle && !ended && !playing && state !== "reserved" && (
              <div className="room-entry">
                <strong>Entry {entryAmount(terms.entry)}</strong>
                {preview && (
                  <span>
                    {before && `Last time ${formatShareDollars(BigInt(before)).slice(1)} · `}50% chance of
                    either Pack
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="room-side">
            {battle && !ended && !playing && <BattleRules entry={entryAmount(terms.entry)} />}
            {state === "finished" ? (
              <div className="room-taken" role="status">
                <h2>{ended}</h2>
              </div>
            ) : ended ? (
              <InPlace because="screen" kind="warning">
                {ended}
              </InPlace>
            ) : (
              !playing &&
              state === "reserved" && (
                <div className="room-taken" role="status">
                  <h2>Both seats taken</h2>
                  <p>Paying opens soon</p>
                </div>
              )
            )}
            {playing && (
              <RoomPlay
                {...playing}
                seat={playing.seat ? 1 : 0}
                now={fixedNow ?? Date.now()}
                pending={pending}
                onAction={onAction}
              />
            )}
            <ToastOf
              kind="warning"
              words={
                !!mine &&
                result.pricesChanged &&
                "Prices changed. Your seat still shows the original entry. You can leave and start a new room."
              }
            />
            <ToastOf words={refreshFailed && "Could not refresh the seats. Trying again…"} />
            <div className="room-actions">
              {playing ? (
                state === "reserved" &&
                !started && (
                  <Button
                    variant="quiet"
                    disabled={!!pending}
                    pending={pending === "leave"}
                    onClick={() => onAction?.("leave")}
                  >
                    Leave
                  </Button>
                )
              ) : state === "finished" && room ? (
                <Button variant="primary" href={resultPath(room.id, seatOf(room.seats, wallet))}>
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
                  <Button
                    variant="primary"
                    disabled={!!pending}
                    pending={pending === "again"}
                    onClick={() => onAction?.("again")}
                  >
                    Play again
                  </Button>
                  {!room && (
                    <Button
                      className="split-invite"
                      disabled={!!pending}
                      pending={pending === "private"}
                      onClick={() => onAction?.("private")}
                    >
                      <SplitIcon name="invite" size={18} />
                      Invite a friend
                    </Button>
                  )}
                </>
              ) : !room ? (
                <>
                  <Button
                    variant="primary"
                    className="split-invite"
                    disabled={!!pending}
                    pending={pending === "private"}
                    onClick={() => onAction?.("private")}
                  >
                    <SplitIcon name="invite" size={18} />
                    Invite a friend
                  </Button>
                  <Button
                    disabled={!!pending}
                    pending={pending === "public"}
                    onClick={() => onAction?.("public")}
                  >
                    Find a Player
                  </Button>
                </>
              ) : mine ? (
                <>
                  {privateRoom &&
                    room.state === "waiting" &&
                    (invite || again ? (
                      <Button variant="primary" className="split-invite" onClick={() => onAction?.("share")}>
                        <SplitIcon name="invite" size={18} />
                        {copied ? "Link copied" : "Share invite"}
                      </Button>
                    ) : (
                      <ToastOf kind="warning" words="Open the original invitation to share it again." />
                    ))}
                  <Button
                    variant="quiet"
                    disabled={!!pending}
                    pending={pending === "leave"}
                    onClick={() => onAction?.("leave")}
                  >
                    Leave
                  </Button>
                </>
              ) : privateRoom && invite ? (
                <Button
                  variant="primary"
                  disabled={!!pending}
                  pending={pending === "invite"}
                  onClick={() => onAction?.("invite")}
                >
                  Reserve a seat
                </Button>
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

/** The token this wallet plays for in a room, or the one the room was made for. */
const mintOf = (room: Room, wallet?: string) =>
  room.seats.find((s) => s.player === wallet)?.mint ?? room.mint;
function seatOf(seats: { player: string }[], wallet?: string) {
  const index = seats.findIndex((s) => s.player === wallet);
  return index < 0 ? undefined : index;
}

export function RoomLobby({ mint }: { mint: string }) {
  return NETWORK === "devnet" ? <Lobby mint={mint} /> : null;
}
function Lobby({ mint }: { mint: string }) {
  const params = useSearchParams();
  const code = params.get("pack") ?? "",
    id = params.get("id"),
    again = params.get("again");
  const { wallet, openConnect, restoring } = useWallet();
  return (
    <LiveRoom
      key={JSON.stringify([mint, code, id, again, wallet?.address])}
      {...{ mint, code, id, again: id === null ? again : null, wallet, openConnect, connecting: restoring }}
    />
  );
}
function LiveRoom({
  mint,
  code,
  id,
  again,
  wallet,
  openConnect,
  connecting,
}: { mint: string; code: string; id: string | null; again: string | null; connecting: boolean } & Pick<
  ReturnType<typeof useWallet>,
  "wallet" | "openConnect"
>) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const client = useQueryClient();
  const options = roomRead(code, id, wallet?.address, again);
  const query = useQuery(options);
  const [pending, setPending] = useState<Action>();
  const toast = useToast();
  const [changed, setChanged] = useState<RoomResult>();
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  // A cached wallet lookup can still point at a room the Player has since left.
  const restoring = id === null && !query.isFetchedAfterMount;
  const data = query.data?.room && id === null && (restoring || query.isError) ? undefined : query.data;
  const room = data?.room;
  useEffect(() => {
    markTestTraffic();
    function readFragment() {
      setSecret(location.hash.match(/^#invite=([a-f0-9]{32})$/)?.[1] ?? "");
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
        roomPath(source, room.kind === "private" ? room.code : code, room.id) + (id ? location.hash : ""),
      );
    }
  }, [room, mint, code, id, again, wallet?.address]);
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
      if (action === "pay" || action === "take-back") {
        if (!room) return;
        const { error } = await roomEntry(wallet, room.id, action === "take-back");
        if (!active.current || wallet.isCurrent?.() === false) return;
        if (error) toast({ kind: "error", text: entryNotices[error] });
        await query.refetch();
        return;
      }
      const rival = data?.again?.rival;
      if (action === "share" && room && (secret || rival)) {
        const path =
          data?.again && rival
            ? againPath(rival.mint, room.code, data.again.id)
            : `${roomPath(room.mint, room.code, room.id)}#invite=${secret}`;
        const url = new URL(path, location.origin).href;
        if ((await shareLink(gameName[room.terms.mode], url)) === "copied") setCopied(true);
        return;
      }
      const fresh = await client.fetchQuery(options);
      if (!active.current || wallet.isCurrent?.() === false) return;
      const terms = room?.terms ?? data?.terms;
      if (action !== "leave" && terms?.hash !== (fresh.room?.terms ?? fresh.terms)?.hash) {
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
      let response: RoomResult;
      if (action === "leave") {
        const seat = room?.seats.find((s) => s.player === wallet.address);
        if (!room?.mine || !seat) return;
        response = await roomAction(wallet, {
          action: "leave-room",
          id: room.id,
          mint: seat.mint,
        });
      } else {
        if (!terms || action === "share") return;
        const own = data?.again?.you.mint ?? mint;
        const choice =
          action === "again" && data?.again
            ? ({ kind: action, again: data.again.id, mint: own, code } as const)
            : action === "invite" && room
              ? ({ kind: action, id: room.id, secret, mint: room.mint, code: room.code } as const)
              : action === "public" || action === "private"
                ? ({ kind: action, mint: own, code } as const)
                : undefined;
        if (!choice) return;
        response = await roomAction(wallet, { action: "reserve-room", hash: terms.hash, ...choice });
      }
      if (!active.current || wallet.isCurrent?.() === false) return;
      if (response.error === "TermsChanged") {
        setChanged({ ...response, room, again: data?.again });
        return;
      }
      if (response.error) {
        toast({
          kind: "error",
          text: actionNotices[response.error] ?? "The room changed. Check the seats and try again.",
        });
        await query.refetch();
        return;
      }
      const next = response.room;
      if (!next) return;
      const key = roomRead(code, next.id, wallet.address).queryKey;
      client.setQueryData(key, { room: next, again: data?.room?.id === next.id ? data.again : undefined });
      // The host may look at their own link later with no wallet connected: that is not an invitation opened.
      if (response.secret) firstOpening(next.id);
      if (again && (action === "again" || action === "leave")) {
        await query.refetch();
        return;
      }
      void client.invalidateQueries({
        queryKey: roomRead(code, null, wallet.address).queryKey,
        refetchType: "none",
      });
      if (action !== "leave") {
        const fragment = response.secret
          ? `#invite=${response.secret}`
          : action === "invite"
            ? location.hash
            : "";
        window.history.replaceState(
          null,
          "",
          roomPath(
            next.kind === "private" ? mintOf(next, wallet.address) : mint,
            next.kind === "private" ? next.code : code,
            next.id,
          ) + fragment,
        );
      }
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
      <div className="page">
        <SiteHeader />
        <main className="games room-lobby">
          <Button variant="quiet" href={gamesPath(mint, code)}>
            ‹ Back to Games
          </Button>
          <h1>Mystery Pack Rooms</h1>
          {query.isPending || restoring ? (
            <p role="status">{why}</p>
          ) : (
            <InPlace because="screen">{why}</InPlace>
          )}
          {!query.isPending && !restoring && <Button onClick={() => void query.refetch()}>Try again</Button>}
        </main>
      </div>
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
    />
  );
}
