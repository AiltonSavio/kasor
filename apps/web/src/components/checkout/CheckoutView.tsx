"use client";

import type { CSSProperties, ReactNode } from "react";
import type { CheckoutCard, CheckoutTheme } from "@/lib/checkout/api";
import type { OfferedPack } from "@/lib/checkout/offer";
import { formatUsdc } from "@/lib/money";
import { formatPrice } from "@/lib/packs";
import { cardPath } from "@/lib/routes";
import "./checkout.css";

/** Everything the window can show, as data: the fixture screens are literals of it. */
export type CheckoutScreen =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "packs";
      packs: OfferedPack[];
      wallet: { name: string; balance: bigint | undefined; adding: boolean } | undefined;
      error?: string;
    }
  | { kind: "waiting"; card: CheckoutCard | undefined }
  | { kind: "opening"; message: string }
  | {
      kind: "reveal";
      card: CheckoutCard;
      buyback: bigint | undefined;
      alwaysSell: boolean;
      busy?: "selling" | "keeping";
      error?: string;
    }
  | { kind: "sold"; card: CheckoutCard; amount: bigint }
  | { kind: "kept"; card: CheckoutCard };

export type CheckoutMoves = {
  back: () => void;
  connect: () => void;
  pay: (code: string) => void;
  sell: () => void;
  keep: () => void;
  continueWaiting: () => void;
  skipWaiting: () => void;
  done: () => void;
};

const NO_MOVES: CheckoutMoves = {
  back: () => {},
  connect: () => {},
  pay: () => {},
  sell: () => {},
  keep: () => {},
  continueWaiting: () => {},
  skipWaiting: () => {},
  done: () => {},
};

const KASOR_THEME: CheckoutTheme = { accent: "#e8c56a", background: "#07090c", text: "#f2efe6" };

const usd = (dollars: number) => `$${dollars.toFixed(2)}`;

function Slab({ card }: { card: CheckoutCard }) {
  return (
    <div className="card-page-slab checkout-slab">
      {card.imageUrl ? (
        // biome-ignore lint/performance/noImgElement: the Player's own Card, which the rip lands on
        <img className="slab" src={card.imageUrl} alt={card.name} draggable={false} />
      ) : (
        <div className="slab-empty" />
      )}
    </div>
  );
}

function PackOffer({ pack, onPay, payable }: { pack: OfferedPack; onPay: () => void; payable: boolean }) {
  return (
    <li className="checkout-pack">
      <div className="checkout-pack-head">
        <h2>{pack.name}</h2>
        <span className="checkout-price">{formatPrice(pack.price)}</span>
      </div>
      <dl className="checkout-facts">
        <div>
          <dt>Worst pull sells for</dt>
          <dd>{usd(pack.worstBuyback)}</dd>
        </div>
        <div>
          <dt>Average pull sells for</dt>
          <dd>
            {pack.averageStated ? "" : "about "}
            {usd(pack.averageBuyback)}
          </dd>
        </div>
      </dl>
      <p className="checkout-odds">
        {pack.odds.map((o, i) => (
          <span key={o.tier}>
            {i > 0 ? <span aria-hidden="true"> · </span> : null}
            {o.tier} {o.odds}
          </span>
        ))}
      </p>
      <button type="button" className="checkout-primary" onClick={onPay} disabled={!payable}>
        Pay {formatPrice(pack.price)}
      </button>
    </li>
  );
}

function Body({
  screen,
  appName,
  on,
}: {
  screen: CheckoutScreen;
  appName: string;
  on: CheckoutMoves;
}): ReactNode {
  switch (screen.kind) {
    case "loading":
      return (
        <p className="checkout-note" aria-live="polite">
          Opening the checkout…
        </p>
      );
    case "failed":
      return (
        <>
          <p className="checkout-error" role="alert">
            {screen.message}
          </p>
          <button type="button" className="checkout-primary" onClick={on.back}>
            Back to {appName}
          </button>
        </>
      );
    case "packs": {
      const { wallet } = screen;
      const held = wallet?.balance;
      return (
        <>
          <p className="checkout-lead">
            Open a pack and deposit what its Card sells for. Pick one to see what you could pull.
          </p>
          {wallet ? (
            <p className="checkout-note" aria-live="polite">
              {wallet.adding
                ? "Adding your starter funds…"
                : `${wallet.name} · ${held === undefined ? "reading your balance" : `${formatUsdc(held)} USDC`}`}
            </p>
          ) : (
            <button type="button" className="checkout-primary" onClick={on.connect}>
              Connect a wallet
            </button>
          )}
          {screen.error ? (
            <p className="checkout-error" role="alert">
              {screen.error}
            </p>
          ) : null}
          <ul className="checkout-packs">
            {screen.packs.map((pack) => (
              <PackOffer
                key={pack.code}
                pack={pack}
                onPay={() => on.pay(pack.code)}
                payable={
                  wallet !== undefined &&
                  !wallet.adding &&
                  held !== undefined &&
                  held >= BigInt(pack.price) * 1_000_000n
                }
              />
            ))}
          </ul>
          {screen.packs.length === 0 ? <p className="checkout-note">No pack is on sale right now.</p> : null}
        </>
      );
    }
    case "waiting":
      return (
        <>
          <h2 className="checkout-title">A pack you paid for is waiting</h2>
          {screen.card ? <Slab card={screen.card} /> : null}
          <p className="checkout-lead">
            {screen.card ? `You pulled ${screen.card.name}.` : "Your pack is still opening."} Finish it here
            before you buy another.
          </p>
          <button type="button" className="checkout-primary" onClick={on.continueWaiting}>
            Continue with it
          </button>
          <button type="button" className="checkout-link" onClick={on.skipWaiting}>
            Not now
          </button>
        </>
      );
    case "opening":
      return (
        <p className="checkout-note" aria-live="polite">
          {screen.message}
        </p>
      );
    case "reveal": {
      const price = screen.buyback === undefined ? undefined : formatUsdc(screen.buyback);
      return (
        <>
          <h2 className="checkout-title">{screen.card.name}</h2>
          <Slab card={screen.card} />
          <p className="checkout-lead">
            {price ? `It sells for ${price} right now.` : "Reading what it sells for…"} Sell it and the USDC
            lands in your wallet, ready to deposit in {appName}.
          </p>
          {screen.error ? (
            <p className="checkout-error" role="alert">
              {screen.error}
            </p>
          ) : null}
          <button
            type="button"
            className="checkout-primary"
            onClick={on.sell}
            disabled={screen.busy !== undefined || price === undefined}
          >
            {screen.busy === "selling"
              ? "Selling…"
              : price
                ? `Sell and deposit ${price}`
                : "Sell and deposit"}
          </button>
          {screen.alwaysSell ? null : (
            <button
              type="button"
              className="checkout-secondary"
              onClick={on.keep}
              disabled={screen.busy !== undefined}
            >
              {screen.busy === "keeping" ? "Keeping…" : "Keep the Card"}
            </button>
          )}
        </>
      );
    }
    case "sold":
      return (
        <>
          <h2 className="checkout-title">Sold for {formatUsdc(screen.amount)}</h2>
          <Slab card={screen.card} />
          <p className="checkout-lead">
            {formatUsdc(screen.amount)} USDC is in your wallet. {appName} will ask you to deposit it.
          </p>
          <button type="button" className="checkout-primary" onClick={on.done}>
            Deposit in {appName}
          </button>
        </>
      );
    case "kept":
      return (
        <>
          <h2 className="checkout-title">{screen.card.name} is yours</h2>
          <Slab card={screen.card} />
          <p className="checkout-lead">
            Nothing was deposited. The Card is in your wallet; you can sell it or borrow against it on Kasor
            later.
          </p>
          <a className="checkout-link" href={cardPath(screen.card.address)} target="_blank" rel="noopener">
            See it on Kasor
          </a>
          <button type="button" className="checkout-primary" onClick={on.done}>
            Back to {appName}
          </button>
        </>
      );
  }
}

/** The checkout window in another app's colours, with its name, and no partner's name or logo. */
export function CheckoutView({
  app,
  screen,
  network,
  on = NO_MOVES,
}: {
  app: { name: string; theme: CheckoutTheme } | undefined;
  screen: CheckoutScreen;
  network: "devnet" | "mainnet";
  on?: CheckoutMoves;
}) {
  const theme = app?.theme ?? KASOR_THEME;
  const appName = app?.name ?? "the app";
  const style = {
    "--co-accent": theme.accent,
    "--co-bg": theme.background,
    "--co-text": theme.text,
  } as CSSProperties;
  return (
    <main className="checkout" style={style}>
      <header className="checkout-head">
        <p className="checkout-app">{app?.name ?? "Pack checkout"}</p>
        <button type="button" className="checkout-close" onClick={on.back} aria-label={`Back to ${appName}`}>
          ×
        </button>
      </header>
      <section className="checkout-body">
        <Body screen={screen} appName={appName} on={on} />
      </section>
      <footer className="checkout-foot">
        <p>Packs are sold by Kasor{network === "devnet" ? " · devnet test money" : ""}</p>
        <p className="checkout-powered">Powered by Kasor</p>
      </footer>
    </main>
  );
}
