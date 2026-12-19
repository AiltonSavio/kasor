import { formatPrice, type Pack } from "@/lib/packs";
import { Button } from "../Button";
import type { LayoutProps } from "./TokenShelf";

export function RowRip({ item, props }: { item: Pack; props: LayoutProps }) {
  const { shelf, rip, actionFor, busy, selectNow } = props;
  const active = shelf.pack === item;
  const action = actionFor?.(item.price);
  const label = action?.label ?? `Rip · ${formatPrice(item.price)}`;
  return (
    <div className="row-rip" data-selected-price={active ? item.price : undefined}>
      {active ? (
        rip
      ) : (
        <Button
          variant="primary"
          sweep
          className="rip"
          aria-label={`${label} · ${item.name}`}
          disabled={!selectNow || props.blocked?.(item.code) || busy || (!!action?.note && !action.offer)}
          onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
            const tile = event.currentTarget.closest<HTMLElement>("[data-choice]");
            if (!selectNow?.(item.code) || tile?.dataset.choice !== item.code) return;
            // Only the freshly selected checkout can authorize the press at this price.
            tile
              .querySelector<HTMLButtonElement>(`[data-selected-price="${item.price}"] button.rip`)
              ?.click();
          }}
        >
          {label}
        </Button>
      )}
    </div>
  );
}
