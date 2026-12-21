"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { NETWORK } from "@/lib/config";
import { roomAction, roomRead } from "@/lib/data/rooms";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { testAmount } from "@/lib/games/availability";
import type { RoomResult } from "@/lib/games/rooms";
import { formatShareDollars } from "@/lib/money";
import { gamesPath, roomPath } from "@/lib/routes";
import { Button } from "../Button";
import { InPlace } from "../InPlace";
import { SiteHeader } from "../SiteHeader";
import { SplitIcon } from "../SplitIcon";
import { ToastOf, useToast } from "../Toasts";
import { useWallet } from "../WalletContext";
import "./games.css";
import "./room.css";

const statuses = {
  changed: "Terms changed",
  expired: "Room expired",
  cancelled: "Room cancelled",
  full: "Room full",
  reserved: "Both seats reserved",
  choosing: "Choose how to play",
  open: "One seat open",
  private: "Waiting for a friend",
  public: "Finding a Player",
};
function statusOf({ room, error }: RoomResult): keyof typeof statuses {
  if (error === "TermsChanged") return "changed";
  if (!room) return "choosing";
  if (room.state === "waiting") return room.mine ? room.kind : "open";
  if (room.state === "reserved" && !room.mine) return "full";
  return room.state;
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
type Action = "private" | "public" | "invite" | "leave" | "review" | "share";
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
  symbols?: Record<string, string>;
};
function Mint({ mint, symbol }: { mint: string; symbol?: string }) {
  const identity = useQuery({ ...mintIdentityRead(mint), enabled: !symbol });
  return (
    <details>
      <summary>
        <bdi>{symbol ?? identity.data?.symbol ?? "Token"}</bdi> · {shortAddress(mint)}
      </summary>
      <code>{mint}</code>
    </details>
  );
}

function Countdown({ cutoff, waiting, fixedNow }: { cutoff: number; waiting: boolean; fixedNow?: number }) {
  const [now, setNow] = useState(() => fixedNow ?? Date.now());
  useEffect(() => {
    if (fixedNow !== undefined || now >= cutoff) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(1000, cutoff - now));
    return () => clearTimeout(timer);
  }, [now, cutoff, fixedNow]);
  const left = cutoff - (fixedNow ?? now);
  const amount = left >= 60000 ? `${Math.ceil(left / 60000)} min` : `${Math.ceil(left / 1000)} sec`;
  return (
    <p role="status" aria-atomic="true">
      <time dateTime={new Date(cutoff).toISOString()}>
        {left <= 0 ? "Time is up" : `${waiting ? "Waiting" : "Reservation"} ends in ${amount}`}
      </time>
    </p>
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
  symbols,
}: PanelProps) {
  const { room, error } = result;
  const terms = room?.terms ?? result.terms;
  const mine = room?.mine;
  const changed = error === "TermsChanged";
  const full = room?.state === "reserved" && !mine;
  const ended = room?.state === "expired" || room?.state === "cancelled" || full;
  const privateRoom = room?.kind === "private";
  const status = statuses[statusOf(result)];
  const fresh = roomPath(mint, room?.code ?? code);
  const representation = privateRoom ? room.mint : mint;
  const amount = (price: string) => formatShareDollars(BigInt(price));
  return (
    <div className="page">
      <SiteHeader />
      <main className="games room-lobby">
        <Button variant="quiet" size="compact" href={gamesPath(mint, code)}>
          ‹ Back to Games
        </Button>
        <h1>Mystery Pack Rooms</h1>
        <section className="room-panel">
          {ended || changed ? (
            <InPlace because="screen" kind="warning">
              {status}
            </InPlace>
          ) : (
            <h2 role="status">{status}</h2>
          )}
          {terms && (
            <>
              <div className="room-pair">
                {terms.packs.map((pack) => (
                  <div key={pack.code}>
                    <strong>{amount(pack.price)}</strong>
                    <span>{pack.name}</span>
                  </div>
                ))}
              </div>
              <strong>Entry {testAmount(BigInt(terms.entry))} each</strong>
              <p>
                Two Players, a {amount(terms.packs[0].price)} and a {amount(terms.packs[1].price)} Pack. A
                fair random pick gives each a 50% chance of either.
              </p>
              <p>
                The {amount(terms.packs[0].price)} Pack costs{" "}
                {amount(String(BigInt(terms.entry) - BigInt(terms.packs[0].price)))} less than your entry.
              </p>
            </>
          )}
          {room ? (
            <>
              <ol>
                {[0, 1].map((index) => {
                  const seat = room.seats[index];
                  return (
                    <li key={index === 0 ? "first" : "second"}>
                      <span>Seat {index + 1}</span>
                      {seat ? (
                        <div>
                          <strong title={seat.player}>
                            {seat.player === wallet ? "You · " : ""}
                            {shortAddress(seat.player)}
                          </strong>
                          <Mint mint={seat.mint} symbol={symbols?.[seat.mint]} />
                        </div>
                      ) : (
                        <span>{ended ? "Closed" : "Open"}</span>
                      )}
                    </li>
                  );
                })}
              </ol>
              {(!ended || full) && (
                <Countdown cutoff={room.cutoff} waiting={room.state === "waiting"} fixedNow={fixedNow} />
              )}
              <ToastOf
                kind="warning"
                words={
                  !!mine &&
                  result.pricesChanged &&
                  "Prices changed. Your seat still shows the original entry. You can leave and start a new room."
                }
              />
            </>
          ) : null}
          {!mine && !ended && !changed && (
            <div>
              Playing for <Mint mint={representation} symbol={symbols?.[representation]} />
            </div>
          )}
          {room?.state === "reserved" ? (
            <p>Paying for seats is not open yet.</p>
          ) : (
            !ended && <p>No payment is taken. You can leave while your seat is reserved.</p>
          )}
          <ToastOf words={refreshFailed && "Could not refresh the seats. Trying again…"} />
          {ended || (changed && room) ? (
            <Button variant="primary" href={fresh}>
              Start a new room
            </Button>
          ) : changed ? (
            <Button onClick={() => onAction?.("review")}>Review current Packs</Button>
          ) : !room ? (
            <>
              <Button
                variant="primary"
                sweep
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
                  <Button
                    variant="primary"
                    sweep
                    className="split-invite"
                    onClick={() => onAction?.("share")}
                  >
                    <SplitIcon name="invite" size={18} />
                    {copied ? "Link copied" : "Share invite"}
                  </Button>
                ) : (
                  <p>Open the original invitation to share it again.</p>
                ))}
              <Button disabled={!!pending} pending={pending === "leave"} onClick={() => onAction?.("leave")}>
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
              <p>
                {privateRoom
                  ? "Use the original invitation to join."
                  : "Public seats are matched automatically."}
              </p>
              <Button href={fresh}>Start a new room</Button>
            </>
          )}
        </section>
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
