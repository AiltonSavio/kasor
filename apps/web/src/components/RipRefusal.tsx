import { packInSentence } from "@/lib/packNames";
import { formatPrice, type Pack } from "@/lib/packs";
import { Button } from "./Button";

export type RipOffer = { pack: Pack; onTake: () => void };

export function RipRefusal({ error, offer }: { error?: string; offer?: RipOffer }) {
  if (!error) return null;
  return (
    <div className="rip-refusal" role="alert">
      <p className="error">{error}</p>
      {offer ? (
        <Button variant="quiet" size="text" className="rip-offer" onClick={offer.onTake}>
          See the {formatPrice(offer.pack.price)} {packInSentence(offer.pack.name)}
        </Button>
      ) : null}
    </div>
  );
}
