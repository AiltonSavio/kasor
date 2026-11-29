import { Pill } from "./Pill";

const shortAddress = (a: string) => `${a.slice(0, 4)}...${a.slice(-4)}`;

/**
 * The account dialog's address line: the short address, the Devnet badge and a small copy icon on one row. "Copied" shows
 * beside the icon for a moment. The full address appears only when the clipboard is blocked, so it can be selected by hand.
 */
export function AccountHead({
  address,
  devnet,
  copied,
  blocked,
  onCopy,
}: {
  address: string;
  devnet: boolean;
  copied: boolean;
  blocked: boolean;
  onCopy: () => void;
}) {
  return (
    <>
      <div className="account-head">
        <span className="account-short">{shortAddress(address)}</span>
        {devnet ? <Pill tone="amber">Devnet</Pill> : null}
        <button type="button" className="account-copy" onClick={onCopy} aria-label="Copy address">
          {copied ? (
            <span className="account-copied" role="status">
              Copied
            </span>
          ) : (
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V6a2 2 0 0 1 2-2h9" />
            </svg>
          )}
        </button>
      </div>
      {blocked ? <p className="muted account-address">{address}</p> : null}
    </>
  );
}
