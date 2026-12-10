"use client";

import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import type { OfferedPack } from "@/lib/checkout/offer";
import type { CheckoutCard, CheckoutTheme } from "@/lib/checkout/session";
import { formatUsdc } from "@/lib/money";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { formatPrice } from "@/lib/packs";
import { cardPath } from "@/lib/routes";
import { Button } from "../Button";
import { PackCarousel } from "../PackCarousel";
import { PackChips } from "../PackChips";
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

type ChoiceWallet = Extract<CheckoutScreen, { kind: "packs" }>["wallet"];

/** The app's packs as Kasor's home shows its own: the type chips, the carousel, then the centred pack's name and price. */
function PackChoice({
  offers,
  wallet,
  onPay,
  onConnect,
}: {
  offers: readonly OfferedPack[];
  wallet: ChoiceWallet;
  onPay: (code: string) => void;
  onConnect: () => void;
}) {
  const [chip, setChip] = useState(ALL.id);
  const [index, setIndex] = useState(0);
  const all = useMemo(() => offers.map((o) => o.pack), [offers]);
  const chips = useMemo(() => chipsFor(all, chip), [all, chip]);
  const shown = useMemo(() => filterPacks(all, chip), [all, chip]);
  const pack = shown[Math.min(index, shown.length - 1)];
  const offer = offers.find((o) => o.pack.code === pack?.code);
  if (!pack || !offer) return <p className="checkout-note">No pack is on sale right now.</p>;
  const held = wallet?.balance;
  const payable = wallet !== undefined && !wallet.adding && held !== undefined && held >= offer.cost;
  return (
    <div className="checkout-choice">
      <PackChips
        chips={chips}
        chosen={chip}
        onChoose={(id) => {
          setChip(id);
          setIndex(indexAfterChip(pack.code, filterPacks(all, id)));
        }}
      />
      <PackCarousel
        key={chip}
        packs={shown}
        index={Math.min(index, shown.length - 1)}
        onIndex={setIndex}
        onOpen={setIndex}
        leaving={false}
      />
      <h2 className="checkout-pack-name">{pack.name}</h2>
      <p className="checkout-pack-price">{formatPrice(pack.price)}</p>
      {wallet ? (
        <Button
          variant="primary"
          className="checkout-rip"
          onClick={() => onPay(pack.code)}
          disabled={!payable}
        >
          Rip · {formatPrice(pack.price)}
        </Button>
      ) : (
        <Button variant="primary" className="checkout-rip" onClick={onConnect}>
          Connect a wallet
        </Button>
      )}
    </div>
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
          <Button variant="primary" onClick={on.back}>
            Back to {appName}
          </Button>
        </>
      );
    case "packs": {
      const { wallet } = screen;
      return (
        <>
          <h2 className="checkout-heading">Deposit with a pack</h2>
          {screen.error ? (
            <p className="checkout-error" role="alert">
              {screen.error}
            </p>
          ) : null}
          <PackChoice offers={screen.packs} wallet={wallet} onPay={on.pay} onConnect={on.connect} />
          {wallet ? (
            <p className="checkout-note" aria-live="polite">
              {wallet.adding
                ? "Adding your starter funds…"
                : `${wallet.name} · ${wallet.balance === undefined ? "reading your balance" : `${formatUsdc(wallet.balance)} USDC`}`}
            </p>
          ) : null}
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
          <Button variant="primary" onClick={on.continueWaiting}>
            Continue with it
          </Button>
          <Button variant="quiet" size="text" className="checkout-skip" onClick={on.skipWaiting}>
            Not now
          </Button>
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
          <Button
            variant="primary"
            onClick={on.sell}
            pending={screen.busy === "selling"}
            disabled={screen.busy !== undefined || price === undefined}
          >
            {screen.busy === "selling"
              ? "Selling…"
              : price
                ? `Sell and deposit ${price}`
                : "Sell and deposit"}
          </Button>
          {screen.alwaysSell ? null : (
            <Button
              variant="secondary"
              onClick={on.keep}
              pending={screen.busy === "keeping"}
              disabled={screen.busy !== undefined}
            >
              {screen.busy === "keeping" ? "Keeping…" : "Keep the Card"}
            </Button>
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
          <Button variant="primary" onClick={on.done}>
            Deposit in {appName}
          </Button>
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
          <Button variant="primary" onClick={on.done}>
            Back to {appName}
          </Button>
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
