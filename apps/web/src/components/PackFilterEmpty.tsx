import { ALL, chipLabel, type FilterChoice, nearestChoices } from "@/lib/packFilter";
import { accentFor, formatPrice, type Pack } from "@/lib/packs";
import { Button } from "./Button";
import { PackArt } from "./PackArt";
import "./pack-filter-empty.css";

/** A chip and price that show no Pack: what is missing, the nearest filters that show one, and every Pack. */
export function PackFilterEmpty({
  catalogue,
  chip,
  price,
  onFilter,
  sealPath,
  sealImage,
  sealName,
}: {
  catalogue: readonly Pack[];
  chip: string;
  price?: number;
  onFilter: (choice: Omit<FilterChoice, "pack"> & { pack?: Pack }) => void;
  sealPath?: string;
  sealImage?: string;
  sealName?: string;
}) {
  const label = catalogue.find((p) => p.category.chip === chip)?.category.label ?? chipLabel(chip);
  const named = chip === ALL.id ? "" : `${label} `;
  const choices = nearestChoices(catalogue, chip, price);
  return (
    <section className="filter-empty" aria-live="polite">
      <h2>{`No ${named}Packs ${price === undefined ? "right now" : `at ${formatPrice(price)}`}`}</h2>
      {choices.length > 0 && (
        <div className="filter-empty-choices">
          {choices.map((c) => (
            <button
              key={`${c.chip} ${c.price}`}
              type="button"
              className="filter-empty-choice"
              onClick={() => onFilter(c)}
            >
              <span className="filter-empty-art">
                <PackArt
                  pack={c.pack}
                  accent={accentFor(c.pack.price)}
                  sealPath={sealPath}
                  sealImage={sealImage}
                  sealName={sealName}
                  priority="low"
                  sizes="120px"
                />
              </span>
              <span className="filter-empty-name">
                {c.chip === ALL.id ? "All Packs" : c.pack.category.label}
              </span>{" "}
              <span className="filter-empty-price">{formatPrice(c.pack.price)}</span>
              <svg className="filter-empty-go" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </button>
          ))}
        </div>
      )}
      <Button variant="primary" onClick={() => onFilter({ chip: ALL.id, price: undefined })}>
        See all Packs
      </Button>
    </section>
  );
}
