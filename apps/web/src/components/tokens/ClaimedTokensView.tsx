import {
  type ClaimedSort,
  type ClaimedToken,
  claimedFigures,
  claimedLayout,
  claimedOrder,
} from "@/lib/tokenPack/claimed";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { IntentLink } from "../IntentLink";
import { Segmented, type SegmentedOption } from "../Segmented";

const ORDERS: SegmentedOption<ClaimedSort>[] = [
  { value: "hot", label: "Hot 7d" },
  { value: "new", label: "New" },
  { value: "volume", label: "Volume" },
];

function Mark({ token }: { token: ClaimedToken }) {
  return token.image ? (
    // biome-ignore lint/performance/noImgElement: a token's picture comes from CoinGecko's hosts, not ours.
    <img className="tk-claimed-mark" src={token.image} alt="" width={40} height={40} loading="lazy" />
  ) : (
    <span className="tk-claimed-mark tk-claimed-letter" aria-hidden="true">
      {token.symbol.slice(0, 1)}
    </span>
  );
}

function Names({ token }: { token: ClaimedToken }) {
  return (
    <span className="tk-claimed-names">
      <Mark token={token} />
      <strong>{token.name}</strong>
      {token.symbol !== token.name ? <span className="tk-claimed-symbol">{token.symbol}</span> : null}
    </span>
  );
}

/** The tokens whose owner claimed a page on Kasor, under the search: cards while there are few, a table after. */
export function ClaimedTokensView({
  tokens: claimed,
  sort,
  onSort,
}: {
  /** CoinGecko's lockup above them, beside the search, credits their prices. */
  tokens: ClaimedToken[] | undefined;
  sort: ClaimedSort;
  onSort: (sort: ClaimedSort) => void;
}) {
  if (!claimed?.length) return null;
  const tokens = claimedOrder(claimed, sort);
  const layout = claimedLayout(tokens.length);
  return (
    <section className="tk-claimed" aria-labelledby="tk-claimed-title" data-layout={layout}>
      <div className="tk-claimed-head">
        <h2 id="tk-claimed-title">Claimed tokens</h2>
        <Segmented label="Order" value={sort} options={ORDERS} onChange={onSort} />
      </div>
      {layout === "cards" ? (
        <ul className="tk-claimed-cards">
          {tokens.map((token) => (
            <li key={token.mint}>
              <IntentLink className="tk-claimed-card" href={mintPath(token.mint)}>
                <Names token={token} />
                <dl>
                  {claimedFigures(token).map(({ label, value, kasor }) => (
                    <div key={label} data-kasor={kasor}>
                      <dt className="tk-claimed-label">{label}</dt>
                      <dd className="tk-claimed-value">{value}</dd>
                    </div>
                  ))}
                </dl>
              </IntentLink>
            </li>
          ))}
        </ul>
      ) : (
        <table className="tk-claimed-table">
          <thead>
            <tr>
              <th scope="col">Token</th>
              {claimedFigures(tokens[0] as ClaimedToken).map(({ label }) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tokens.map((token) => (
              <tr key={token.mint}>
                <th scope="row">
                  <IntentLink className="tk-claimed-row-link" href={mintPath(token.mint)}>
                    <Names token={token} />
                  </IntentLink>
                </th>
                {claimedFigures(token).map(({ label, value, kasor }) => (
                  <td key={label} data-label={label} data-kasor={kasor}>
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
