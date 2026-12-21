"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { hexToRgb } from "@/lib/carousel";
import { NETWORK } from "@/lib/config";
import { roomAction, roomEntry, roomRead } from "@/lib/data/rooms";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { explorerAddressUrl } from "@/lib/explorer";
import { testAmount } from "@/lib/games/availability";
import type { EntryError, RoomResult } from "@/lib/games/rooms";
import { formatShareDollars } from "@/lib/money";
import { accentFor, categoryOf } from "@/lib/packs";
import { gamesPath, roomPath } from "@/lib/routes";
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
import { MintLogo } from "./MintHeader";
import { type PlayAction, RoomPlay } from "./RoomPlay";
import "./games.css";
import "./room.css";

const statuses = {
  changed: "Terms changed",
  expired: "Room expired",
  cancelled: "Room cancelled",
  full: "Room full",
};
function endedStatus({ room, error }: RoomResult) {
  if (error === "TermsChanged") return statuses.changed;
  if (room?.state === "reserved" && !room.mine) return statuses.full;
  if (room?.state === "expired" || room?.state === "cancelled") return statuses[room.state];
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
type Action = PlayAction | "private" | "public" | "invite" | "leave" | "review" | "share";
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
};
type Detail = { mint: string; symbol: string };
function Seat({
  mint,
  player,
  wallet,
  identities,
  inspect,
}: Pick<PanelProps, "mint" | "wallet" | "identities"> & {
  player?: string;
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
        className="room-mark"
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
}: PanelProps) {
  const { room } = result;
  const terms = room?.terms ?? result.terms;
  const mine = room?.mine;
  const changed = result.error === "TermsChanged";
  const [detail, inspect] = useState<Detail>();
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
  const cards = playing?.play?.packs;
  const ended = playing ? undefined : endedStatus(result);
  const privateRoom = room?.kind === "private";
  const fresh = roomPath(mint, room?.code ?? code);
  const preview = !ended && (!room || (!mine && privateRoom && invite));
  const own = playing?.seat ?? mine?.index;
  const near = preview ? { mint: privateRoom ? room.mint : mint } : room?.seats[own ?? 0];
  const far = room?.seats[preview || own === 1 ? 0 : 1];
  const packs = terms.packs.map((pack) => ({
    ...pack,
    price: Number(pack.price) / 1_000_000,
    amount: formatShareDollars(BigInt(pack.price)).replace(/\.00$/, ""),
    category: categoryOf(pack.code, pack.name),
  }));
  const selected = packs.find((pack) => pack.code === code) ?? packs[0];
  const accent = { "--split-accent": hexToRgb(accentFor(selected.price)).join(" ") } as React.CSSProperties;
  const seatProps = { wallet, identities, inspect };
  return (
    <div className="page">
      <SiteHeader />
      <main className="games room-lobby" aria-label="Mystery Pack Rooms" style={accent}>
        <section
          className="room-panel"
          data-layout={playing ? "playing" : ended ? "ended" : preview ? "preview" : state}
        >
          {preview && <h1>Mystery Pack Rooms</h1>}
          <div className="room-table">
            <div className="room-felt" aria-hidden="true" />
            <div className="room-far">{far ? <Seat {...seatProps} {...far} /> : <OpenSeat />}</div>
            {room && !ended && !preview && state === "waiting" && (
              <Countdown cutoff={room.cutoff} fixedNow={fixedNow} />
            )}
            <div className="room-pair">
              {packs.map((pack, i) => (
                <div className="room-pack" key={pack.code}>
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
                  <div className={preview ? "room-price" : "visually-hidden"}>
                    <strong>{pack.amount}</strong>
                    <span>{pack.name}</span>
                  </div>
                </div>
              ))}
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
            </div>
            <div className="room-near">{near ? <Seat {...seatProps} {...near} /> : <OpenSeat />}</div>
            {!ended && !playing && state !== "reserved" && (
              <div className="room-entry">
                <strong>Entry {testAmount(BigInt(terms.entry))}</strong>
                {preview && <span>50% chance of either Pack</span>}
              </div>
            )}
          </div>
          {ended ? (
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
            ) : ended && (!changed || room) ? (
              <Button variant="primary" href={fresh}>
                {changed ? "Review current Packs" : "Start a new room"}
              </Button>
            ) : changed ? (
              <Button variant="primary" onClick={() => onAction?.("review")}>
                Review current Packs
              </Button>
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
                  (invite ? (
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

export function RoomLobby({ mint }: { mint: string }) {
  return NETWORK === "devnet" ? <Lobby mint={mint} /> : null;
}
function Lobby({ mint }: { mint: string }) {
  const params = useSearchParams();
  const code = params.get("pack") ?? "",
    id = params.get("id");
  const { wallet, openConnect } = useWallet();
  return (
    <LiveRoom
      key={JSON.stringify([mint, code, id, wallet?.address])}
      {...{ mint, code, id, wallet, openConnect }}
    />
  );
}
function LiveRoom({
  mint,
  code,
  id,
  wallet,
  openConnect,
}: { mint: string; code: string; id: string | null } & Pick<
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
  const options = roomRead(code, id, wallet?.address);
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
    function readFragment() {
      setSecret(location.hash.match(/^#invite=([a-f0-9]{32})$/)?.[1] ?? "");
    }
    readFragment();
    window.addEventListener("hashchange", readFragment);
    return () => window.removeEventListener("hashchange", readFragment);
  }, []);
  useEffect(() => {
    if (!room) return;
    const source = room.kind === "private" ? room.mint : mint;
    if (id === null || source !== mint || (room.kind === "private" && code !== room.code)) {
      window.history.replaceState(
        null,
        "",
        roomPath(source, room.kind === "private" ? room.code : code, room.id) + (id ? location.hash : ""),
      );
    }
  }, [room, mint, code, id]);
  async function act(action: Action) {
    if (pending) return;
    if (action === "review") {
      setChanged(undefined);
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
      if (action === "share" && room && secret) {
        const url = `${new URL(roomPath(room.mint, room.code, room.id), location.origin).href}#invite=${secret}`;
        if (navigator.share) await navigator.share({ title: "Mystery Pack Rooms", url });
        else {
          await navigator.clipboard.writeText(url);
          setCopied(true);
        }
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
        const choice =
          action === "invite" && room
            ? ({ kind: action, id: room.id, secret, mint: room.mint, code: room.code } as const)
            : action === "public" || action === "private"
              ? ({ kind: action, mint, code } as const)
              : undefined;
        if (!choice) return;
        response = await roomAction(wallet, { action: "reserve-room", hash: terms.hash, ...choice });
      }
      if (!active.current || wallet.isCurrent?.() === false) return;
      if (response.error === "TermsChanged") {
        setChanged({ ...response, room });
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
      client.setQueryData(key, { room: next });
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
            next.kind === "private" ? next.mint : mint,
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
