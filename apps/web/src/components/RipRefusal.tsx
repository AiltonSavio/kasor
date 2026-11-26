import { formatPrice, type Pack } from "@/lib/packs";

export type RipOffer = { pack: Pack; onTake: () => void };

/** Why the rip did not happen (no money moved), and the next pack of the same category to try instead, when there is one. */
export function RipRefusal({ error, offer }: { error?: string; offer?: RipOffer }) {
  if (!error) return null;
  return (
    <div className="rip-refusal" role="alert">
      <p className="error">{error}</p>
      {offer ? (
        <button type="button" className="link-btn rip-offer" onClick={offer.onTake}>
          See the {formatPrice(offer.pack.price)} {offer.pack.name}
        </button>
      ) : null}
    </div>
  );
}
