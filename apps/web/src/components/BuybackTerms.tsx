import { Countdown } from "./Countdown";
import { Info } from "./Info";
import { Tile } from "./Tile";

export function BuybackTerms({ price, end, info }: { price: string; end?: number; info?: string }) {
  return (
    <div className="inspection-offer">
      <Tile
        label="Buyback Price"
        value={price}
        info={info ? <Info label="the Buyback Price">{info}</Info> : undefined}
      />
      {end !== undefined && <Countdown kind="window" endsAt={Math.floor(end / 1000)} />}
    </div>
  );
}
