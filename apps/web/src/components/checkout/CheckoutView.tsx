"use client";

import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import type { OfferedPack } from "@/lib/checkout/offer";
import type { CheckoutCard, CheckoutTheme, DepositQuote } from "@/lib/checkout/session";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { formatUsdc } from "@/lib/money";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { formatPrice } from "@/lib/packs";
import { cardPath } from "@/lib/routes";
import { formatTokenAmount } from "@/lib/tokenPay";
import { swapsOn } from "@/lib/tokenSwap";
import { Button } from "../Button";
import { PackCarousel } from "../PackCarousel";
import { PackChips } from "../PackChips";
import { AnyTokenLine } from "../TokenPaySheet";
import "./checkout.css";

/** The sale in the app's deposit token: being read, or CoinGecko's price and verdict. Absent when the app takes USDC. */
export type DepositShown = DepositQuote | "reading";

/** The swap of the sale's USDC into the deposit token, on mainnet. */
export type SwapShown = { busy?: string; error?: string; done?: { amount: bigint; decimals: number } };

/** Everything the window can show, as data: the fixture screens are literals of it. */
export type CheckoutScreen =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "packs";
      packs: OfferedPack[];
      wallet: { name: string; balance: bigint | undefined; adding: boolean } | undefined;
      error?: string;
      hint?: string;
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
      deposit?: DepositShown;
    }
  | { kind: "sold"; card: CheckoutCard; amount: bigint; deposit?: DepositShown; swap?: SwapShown }
  | { kind: "kept"; card: CheckoutCard };

export type CheckoutMoves = {
  back: () => void;
  connect: () => void;
  pay: (code: string) => void;
  payWithToken: (code: string) => void;
  sell: () => void;
  swap: () => void;
  keep: () => void;
  continueWaiting: () => void;
  skipWaiting: () => void;
  done: () => void;
};

const NO_MOVES: CheckoutMoves = {
  back: () => {},
  connect: () => {},
  pay: () => {},
  payWithToken: () => {},
  sell: () => {},
  swap: () => {},
  keep: () => {},
  continueWaiting: () => {},
  skipWaiting: () => {},
  done: () => {},
};

const KASOR_THEME: CheckoutTheme = { accent: "#e8c56a", background: "#07090c", text: "#f2efe6" };

function Slab({ card }: { card: CheckoutCard }) {
  return (
    <div className="card-page-slab checkout-slab" data-card={card.address}>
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

/** CoinGecko's credit, wherever its prices show: its words and its link. */
function CoinGeckoCredit() {
  return (
    <p className="checkout-credit">
      <a href={ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
        {ATTRIBUTION.text}
      </a>
    </p>
  );
}

const tokenAmount = (q: DepositQuote) =>
  `${formatTokenAmount(BigInt(q.amount), q.decimals, "down")} ${q.symbol}`;

/** The sale's worth in the app's deposit token, under its price in USDC. */
function DepositLine({ deposit, appName }: { deposit: DepositShown | undefined; appName: string }) {
  if (deposit === undefined) return null;
  if (deposit === "reading")
    return (
      <p className="checkout-note" aria-live="polite">
        Reading its worth in {appName}'s token…
      </p>
    );
  if (deposit.amount === "0") return null;
  return (
    <p className="checkout-note checkout-deposit" aria-live="polite">
      About <strong>{tokenAmount(deposit)}</strong> at CoinGecko's price, the token {appName} takes.
    </p>
  );
}

/** After the sale, on an app that takes a token: the swap into it on mainnet, or why there is none. */
function SoldInToken({
  screen,
  appName,
  network,
  on,
}: {
  screen: Extract<CheckoutScreen, { kind: "sold" }>;
  appName: string;
  network: "devnet" | "mainnet";
  on: CheckoutMoves;
}) {
  const { deposit, swap } = screen;
  const usdc = formatUsdc(screen.amount);
  const depositUsdc = (
    <Button variant="primary" onClick={on.done}>
      Deposit in {appName}
    </Button>
  );
  if (swap?.done) {
    // From the swap the server read off the chain: the price read can be late or down, the swap stays done.
    const symbol = deposit && deposit !== "reading" ? deposit.symbol : `of the token ${appName} takes`;
    const got = `${formatTokenAmount(swap.done.amount, swap.done.decimals, "down")} ${symbol}`;
    return (
      <>
        <p className="checkout-lead">
          Swapped into {got}. It is in your wallet, and {appName} will ask you to deposit it.
        </p>
        {depositUsdc}
      </>
    );
  }
  const lead = (
    <p className="checkout-lead">
      {usdc} USDC is in your wallet. {appName} will ask you to deposit it.
    </p>
  );
  if (!deposit || deposit === "reading" || (deposit.amount === "0" && deposit.verdict !== "cant-pay"))
    return (
      <>
        {lead}
        <DepositLine deposit={deposit} appName={appName} />
        {depositUsdc}
      </>
    );
  const why =
    deposit.verdict === "cant-pay"
      ? `${appName} takes ${deposit.symbol}, but this checkout can't swap into it: ${deposit.reason}`
      : !swapsOn(network)
        ? `Swapping into ${deposit.symbol} works on mainnet only. Deposit the USDC on devnet.`
        : undefined;
  return (
    <>
      {lead}
      <DepositLine deposit={deposit} appName={appName} />
      {deposit.verdict === "thin-market" && !why ? <p className="checkout-note">{deposit.reason}</p> : null}
      {why ? <p className="checkout-note">{why}</p> : null}
      {swap?.error ? (
        <p className="checkout-error" role="alert">
          {swap.error}
        </p>
      ) : null}
      {swap?.busy ? (
        <p className="checkout-note" role="status">
          {swap.busy}
        </p>
      ) : null}
      {why ? (
        depositUsdc
      ) : (
        <>
          <Button variant="primary" onClick={on.swap} pending={swap?.busy !== undefined}>
            {swap?.busy ? "Swapping…" : `Swap into ${deposit.symbol} and deposit`}
          </Button>
          <Button variant="quiet" disabled={swap?.busy !== undefined} onClick={on.done}>
            Deposit the USDC instead
          </Button>
        </>
      )}
      <CoinGeckoCredit />
    </>
  );
}

/** The app's packs as Kasor's home shows its own: the type chips, the carousel, then the centred pack's name and price. */
function PackChoice({
  offers,
  wallet,
  swaps,
  onPay,
  onPayWithToken,
  onConnect,
}: {
  offers: readonly OfferedPack[];
  wallet: ChoiceWallet;
  /** Mainnet: short of a pack's price, Rip opens the token sheet. Devnet: a link shows the sheet's verdicts only. */
  swaps: boolean;
  onPay: (code: string) => void;
  onPayWithToken: (code: string) => void;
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
  const short = wallet !== undefined && !wallet.adding && held !== undefined && held < offer.cost;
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
          onClick={() => (short && swaps ? onPayWithToken(pack.code) : onPay(pack.code))}
          disabled={!payable && !(short && swaps)}
        >
          Rip · {formatPrice(pack.price)}
        </Button>
      ) : (
        <Button variant="primary" className="checkout-rip" onClick={onConnect}>
          Connect a wallet
        </Button>
      )}
      {short && swaps && held !== undefined ? <AnyTokenLine held={held} /> : null}
      {short && !swaps ? (
        <Button
          variant="quiet"
          size="text"
          className="checkout-token"
          onClick={() => onPayWithToken(pack.code)}
        >
          Pay with a token you hold
        </Button>
      ) : null}
    </div>
  );
}

function Body({
  screen,
  appName,
  network,
  on,
}: {
  screen: CheckoutScreen;
  appName: string;
  network: "devnet" | "mainnet";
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
          {/* With no packs and an error, the error is why: the list was not read, so none is said to be off sale. */}
          {screen.packs.length === 0 && screen.error ? null : (
            <PackChoice
              offers={screen.packs}
              wallet={wallet}
              swaps={swapsOn(network)}
              onPay={on.pay}
              onPayWithToken={on.payWithToken}
              onConnect={on.connect}
            />
          )}
          {screen.hint ? (
            <p className="checkout-note" aria-live="polite">
              {screen.hint}
            </p>
          ) : null}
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
          <DepositLine deposit={screen.deposit} appName={appName} />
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
          {screen.deposit && screen.deposit !== "reading" && screen.deposit.amount !== "0" ? (
            <CoinGeckoCredit />
          ) : null}
        </>
      );
    }
    case "sold":
      return (
        <>
          <h2 className="checkout-title">Sold for {formatUsdc(screen.amount)}</h2>
          <Slab card={screen.card} />
          <SoldInToken screen={screen} appName={appName} network={network} on={on} />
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
  asPicture = false,
}: {
  app: { name: string; theme: CheckoutTheme } | undefined;
  screen: CheckoutScreen;
  network: "devnet" | "mainnet";
  on?: CheckoutMoves;
  /** Drawn as a picture inside another page (the Developers page): not the page's main, not a whole screen tall. */
  asPicture?: boolean;
}) {
  const theme = app?.theme ?? KASOR_THEME;
  const appName = app?.name ?? "the app";
  const style = {
    "--co-accent": theme.accent,
    "--co-bg": theme.background,
    "--co-text": theme.text,
  } as CSSProperties;
  const Root = asPicture ? "div" : "main";
  return (
    <Root className={asPicture ? "checkout checkout-picture" : "checkout"} style={style}>
      <header className="checkout-head">
        <p className="checkout-app">{app?.name ?? "Pack checkout"}</p>
        <button type="button" className="checkout-close" onClick={on.back} aria-label={`Back to ${appName}`}>
          ×
        </button>
      </header>
      <section className="checkout-body">
        <Body screen={screen} appName={appName} network={network} on={on} />
      </section>
      <footer className="checkout-foot">
        <p>Packs are sold by Kasor{network === "devnet" ? " · devnet test money" : ""}</p>
        <p className="checkout-powered">Powered by Kasor</p>
      </footer>
    </Root>
  );
}
