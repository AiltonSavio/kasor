"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { tileName, titleSize } from "@/lib/cardName";
import { NETWORK } from "@/lib/config";
import { cardDataRead } from "@/lib/data/cards";
import { packListRead } from "@/lib/data/packs";
import { resultRead } from "@/lib/data/rooms";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import type { GameResult, Pull } from "@/lib/games/result";
import { gameName, type Mode, type RoomError } from "@/lib/games/rooms";
import { noteResultSeen } from "@/lib/games/seen";
import { markTestTraffic } from "@/lib/games/traffic";
import { formatShareDollars } from "@/lib/money";
import { cardRarity, tierStyle } from "@/lib/rarity";
import { againPath, CARDS, cardPath, gamesPath, resultPath, TOKENS } from "@/lib/routes";
import { shareLink } from "@/lib/shareLink";
import { Button } from "../Button";
import { CardImage } from "../CardImage";
import { InPlace } from "../InPlace";
import { SiteHeader } from "../SiteHeader";
import { useToast } from "../Toasts";
import { useWallet } from "../WalletContext";
import { BattleOutcome, resultSides } from "./Battle";
import { BoardResult } from "./Board";
import "./games.css";
import "./room.css";
import "./result.css";

const whole = (amount: string) => amount.replace(/\.00$/, "");
const dollars = (cents: number) => whole(formatShareDollars(BigInt(cents) * 10_000n));

function useCard(card?: string) {
  const { data } = useQuery({ ...cardDataRead(card ?? ""), enabled: !!card });
  const { name, grade } = data?.fullName ? tileName(data.fullName) : { name: "Card" };
  return { name, grade, url: data?.imageUrl };
}
const valueText = (pull: Pull, price: string) =>
  pull.state === "compensated" ? price : pull.cents === null ? "Value pending" : dollars(pull.cents);

function Hero({ pull, price, who }: { pull: Pull; price: string; who: string }) {
  const { name, grade, url } = useCard(pull.card);
  const back = pull.state === "compensated";
  const value = valueText(pull, price);
  return (
    <>
      {pull.card && !back && (
        <div className="result-slab">
          <CardImage card={pull.card} url={url} name={name} />
        </div>
      )}
      <div className="result-words">
        <p className="result-who">{who}</p>
        <h1 data-size={back ? undefined : titleSize(name)}>{back ? `${price} back` : name}</h1>
        {!back && grade && <p className="result-grade">{grade}</p>}
        {!back && (
          <p
            className="result-value"
            data-pending={pull.cents === null}
            style={{ "--chars": value.length } as React.CSSProperties}
          >
            {value}
          </p>
        )}
        <p>
          {back ? `The ${price} Pack did not open, so its price was paid back` : `From the ${price} Pack`}
        </p>
      </div>
    </>
  );
}

function Other({ pull, price, who }: { pull: Pull; price: string; who?: string }) {
  const { name, url } = useCard(pull.card);
  const back = pull.state === "compensated";
  return (
    <section className="result-other" aria-label={who ? `${who}'s Card` : "The other Card"}>
      {pull.card && !back && (
        <div className="result-thumb">
          <CardImage card={pull.card} url={url} name={name} />
        </div>
      )}
      <p>
        {who && <>{who} · </>}
        {price} Pack
        {back && <span>Paid back</span>}
      </p>
      <strong>{valueText(pull, price)}</strong>
    </section>
  );
}

export function ResultPanel({
  result,
  seat,
  copied,
  onShare,
}: {
  result: GameResult;
  /** The Seat whose Player shared this address. */
  seat?: 0 | 1;
  copied?: boolean;
  onShare?: () => void;
}) {
  const { seats, pulls, you, finish } = result;
  const best = pulls.toSorted((a, b) => (b.cents ?? 0) - (a.cents ?? 0));
  const lead = pulls.find((p) => p.seat !== undefined && p.seat === (you ?? seat)) ?? best[0];
  const other = pulls.find((p) => p !== lead);
  const price = (p: Pull) => whole(formatShareDollars(BigInt(result.packs[p.pack].price)));
  const player = (p: Pull) => (p.seat === undefined ? undefined : shortAddress(seats[p.seat].player));
  const mine = you !== undefined && lead?.seat === you;
  const mint = seats[you ?? lead?.seat ?? 0].mint;
  const symbol = useQuery(mintIdentityRead(mint)).data?.symbol;
  const packs = useQuery({ ...packListRead(), enabled: result.mode !== "battle" }).data;
  const tier =
    lead?.cents != null
      ? cardRarity(
          { insuredValue: lead.cents / 100 },
          packs?.find((p) => p.code === result.packs[lead.pack].code),
        )?.tier
      : undefined;
  const named = lead && player(lead);
  const over =
    finish === "void"
      ? "This game was withdrawn"
      : finish === "unwound"
        ? "This room was called off and both entries were paid back"
        : undefined;
  const { battle } = result;
  if (battle && !over) {
    const near = you ?? seat ?? lead?.seat ?? 0;
    const sides = resultSides(result, battle, near);
    const player = you !== undefined;
    const taken = battle.winner === "tie" || battle.winner === "none" ? near : battle.winner;
    const slots = taken !== near ? [] : battle.winner === near ? sides : [sides[0]];
    const cards = slots.flatMap(({ card, back }) => (card && !back ? [card] : []));
    const again = player && (
      <Button
        variant={cards.length ? undefined : "primary"}
        href={againPath(mint, result.code, result.id, result.mode)}
      >
        Play again
      </Button>
    );
    return (
      <div className="page">
        <SiteHeader />
        <main className="games battle" aria-label="Pack Battle">
          <BattleOutcome
            winner={battle.winner}
            sides={sides}
            pack={result.packs[0]}
            score={result.delta && <BoardResult delta={result.delta} now={result.now} />}
          >
            {player && cards.length === 2 && (
              <Button variant="primary" href={CARDS}>
                See your Cards
              </Button>
            )}
            {player && cards.length === 1 && (
              <Button variant="primary" href={cardPath(cards[0].address)}>
                See your Card
              </Button>
            )}
            {again || (
              <Button variant="primary" href={gamesPath(mint, result.code)}>
                Play for {symbol ?? "this token"}
              </Button>
            )}
            {player && (
              <Button variant="quiet" className="battle-share" onClick={onShare}>
                {copied ? "Link copied" : "Share"}
              </Button>
            )}
          </BattleOutcome>
        </main>
      </div>
    );
  }
  return (
    <div className="page">
      <SiteHeader />
      <main
        className="games result"
        data-lit={(!over && !!lead) || undefined}
        style={tier && tierStyle(tier)}
      >
        {over || !lead ? (
          <div className="result-over">
            <h1>{gameName[result.mode]}</h1>
            <InPlace because="screen" kind="warning">
              {over}
            </InPlace>
          </div>
        ) : (
          <section className="result-hero">
            <Hero
              pull={lead}
              price={price(lead)}
              who={mine ? "You got" : named ? `${named} got` : "From this room"}
            />
          </section>
        )}
        <div className="result-actions">
          {mine && lead?.card && lead.state !== "compensated" && !over && (
            <Button variant="primary" href={cardPath(lead.card)}>
              See your Card
            </Button>
          )}
          {you === undefined ? (
            <Button variant="primary" href={gamesPath(mint, result.code)}>
              Play for {symbol ?? "this token"}
            </Button>
          ) : (
            <Button href={againPath(mint, result.code, result.id, result.mode)}>Play again</Button>
          )}
          {you !== undefined && !over && (
            <Button variant="quiet" className="result-share" onClick={onShare}>
              {copied ? "Link copied" : "Share"}
            </Button>
          )}
        </div>
        {!over && (
          <div className="result-more">
            {other && <Other pull={other} price={price(other)} who={player(other)} />}
            {result.delta && <BoardResult delta={result.delta} now={result.now} />}
          </div>
        )}
      </main>
    </div>
  );
}

const words: Partial<Record<RoomError, string>> = {
  ResultPending: "This room has not finished yet.",
  RoomMissing: "Room not found",
  RoomsClosed: "Not open yet",
};

type Asked = { id: string; seat?: 0 | 1; mode?: Mode };
export function RoomResult(asked: Asked) {
  return NETWORK === "devnet" ? <Loaded {...asked} /> : null;
}
function Loaded({ id, seat, mode = "room" }: Asked) {
  const { wallet, restoring } = useWallet();
  const query = useQuery({ ...resultRead(id, wallet?.address), enabled: !restoring });
  const [copied, setCopied] = useState(false);
  useEffect(markTestTraffic, []);
  const toast = useToast();
  const result = query.data?.result;
  const shown = result !== undefined;
  useEffect(() => {
    if (shown) noteResultSeen(id);
  }, [shown, id]);
  async function share() {
    // Built from the room and the Seat alone, so nothing else in this address can travel with it.
    const url = new URL(resultPath(id, result?.you, result?.mode), location.origin).href;
    try {
      if ((await shareLink(gameName[result?.mode ?? mode], url)) === "copied") setCopied(true);
    } catch {
      toast({ kind: "error", text: "Could not share the link." });
    }
  }
  if (result) return <ResultPanel {...{ result, seat, copied }} onShare={() => void share()} />;
  const error = query.data?.error;
  return (
    <div className="page">
      <SiteHeader />
      <main className="games room-lobby">
        <h1>{gameName[mode]}</h1>
        {query.isPending ? (
          <p role="status">Loading the result…</p>
        ) : error === "ResultPending" ? (
          <p role="status">{words[error]}</p>
        ) : (
          <InPlace because="screen">{(error && words[error]) ?? "Could not load the result."}</InPlace>
        )}
        {query.isError && <Button onClick={() => void query.refetch()}>Try again</Button>}
        {error && error !== "ResultPending" && <Button href={TOKENS}>See Tokens</Button>}
      </main>
    </div>
  );
}
