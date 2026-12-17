"use client";

import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import type { RipDetail } from "@/lib/checkout/look";
import type { OfferedPack } from "@/lib/checkout/offer";
import { TWO_APPROVALS } from "@/lib/checkout/sellFor";
import type { CheckoutCard, CheckoutTheme } from "@/lib/checkout/session";
import { STALE_APPROVAL } from "@/lib/checkout/session";
import type { AppNotice } from "@/lib/checkoutRun/app";
import { PRICE_CREDIT } from "@/lib/coingeckoCredit";
import { formatUsdc, soldDollars, soldUsdc } from "@/lib/money";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { formatPrice } from "@/lib/packs";
import { cardPath } from "@/lib/routes";
import { swapsOn } from "@/lib/tokenSwap";
import { Button } from "../Button";
import { PackCarousel } from "../PackCarousel";
import { PackChips } from "../PackChips";
import { TokenAmount } from "../TokenAmount";
import { AnyTokenLine } from "../TokenPaySheet";
import { shortSwapNotice } from "../tokens/ShortSwapNotice";
import "./checkout.css";

import type { ApprovalTerms, CheckoutScreen, DepositShown } from "@/lib/checkoutRun/appScreen";

export type { CheckoutScreen, DepositShown, SwapShown } from "@/lib/checkoutRun/appScreen";

export type CheckoutMoves = {
  back: () => void;
  connect: () => void;
  pay: (code: string) => void;
  payWithToken: (code: string) => void;
  sell: () => void;
  swap: () => void;
  retryDeposit: () => void;
  checkAgain: () => void;
  keep: () => void;
  continueWaiting: () => void;
  skipWaiting: () => void;
  skipReview: () => void;
  done: () => void;
};

const NO_MOVES: CheckoutMoves = {
  back: () => {},
  connect: () => {},
  pay: () => {},
  payWithToken: () => {},
  sell: () => {},
  swap: () => {},
  retryDeposit: () => {},
  checkAgain: () => {},
  keep: () => {},
  continueWaiting: () => {},
  skipWaiting: () => {},
  skipReview: () => {},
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

const factOf = (facts: readonly RipDetail[], label: RipDetail["label"]) =>
  facts.find((f) => f.label === label)?.value;

/** The Card's facts in one row under its name. */
function Facts({ facts }: { facts: readonly RipDetail[] }) {
  if (facts.length === 0) return null;
  return (
    <dl className="checkout-facts">
      {facts.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

type ChoiceWallet = Extract<CheckoutScreen, { kind: "packs" }>["wallet"];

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
      About{" "}
      <strong>
        <TokenAmount amount={BigInt(deposit.amount)} decimals={deposit.decimals} token={deposit} />
      </strong>{" "}
      at{" "}
      <a href={PRICE_CREDIT.url} target="_blank" rel="noopener noreferrer">
        CoinGecko's price
      </a>
      , the token {appName} takes.
    </p>
  );
}

function SolNeed({ lamports }: { lamports: number }) {
  return (
    <>
      You need <TokenAmount amount={BigInt(lamports)} decimals={9} token={{ symbol: "SOL" }} how="exact" />{" "}
      for fees and account creation.
    </>
  );
}
function Notice({ notice }: { notice: AppNotice }) {
  return typeof notice === "string" ? (
    notice
  ) : (
    <>
      Not enough SOL. <SolNeed lamports={notice.solNeedLamports} />
    </>
  );
}
function Terms({ terms }: { terms: ApprovalTerms }) {
  return (
    <p className="checkout-note" role="status">
      {terms.twoApprovals ? `${TWO_APPROVALS} ` : null}You receive at least{" "}
      <TokenAmount
        amount={terms.amount}
        decimals={terms.decimals}
        token={{ symbol: terms.symbol }}
        how="exact"
      />
      .
      {terms.solNeedLamports !== undefined ? (
        <>
          {" "}
          <SolNeed lamports={terms.solNeedLamports} />
        </>
      ) : null}
    </p>
  );
}
function SoldInToken({
  screen,
  appName,
  on,
}: {
  screen: Extract<CheckoutScreen, { kind: "sold" }>;
  appName: string;
  on: CheckoutMoves;
}) {
  const { deposit, swap } = screen;
  const usdc = soldUsdc(screen.amount);
  const depositUsdc = (
    <Button variant="primary" onClick={on.done}>
      Deposit in {appName}
    </Button>
  );
  if (swap?.done) {
    const token = deposit && deposit !== "reading" ? deposit : undefined;
    const got = (
      <>
        <TokenAmount amount={swap.done.amount} decimals={swap.done.decimals} token={token} />
        {token ? null : ` of the token ${appName} takes`}
      </>
    );
    return (
      <p className="checkout-lead" role="status">
        Swapped into {got}. Back to {appName} to finish your deposit.
      </p>
    );
  }
  if (swap?.busy)
    return (
      <p className="checkout-note" role="status">
        {swap.busy}
      </p>
    );
  if (!deposit && !swap && !screen.priceFailed)
    return (
      <p className="checkout-lead" role="status">
        Back to {appName} to finish your deposit.
      </p>
    );
  const lead = (
    <p className="checkout-lead">
      {usdc} is in your wallet. {appName} will ask you to deposit it.
    </p>
  );
  if (!deposit || deposit === "reading" || (deposit.amount === "0" && deposit.verdict !== "cant-pay"))
    return (
      <>
        {lead}
        <DepositLine deposit={deposit} appName={appName} />
        {swap?.error ? (
          <p className="checkout-error" role="alert">
            <Notice notice={swap.error} />
          </p>
        ) : null}
        {screen.priceFailed ? (
          <>
            <p className="checkout-error" role="alert">
              We could not read the token price.
            </p>
            <Button variant="primary" onClick={on.retryDeposit}>
              Try again
            </Button>
          </>
        ) : null}
        {depositUsdc}
      </>
    );
  const why =
    deposit.verdict === "cant-pay"
      ? `${appName} takes ${deposit.symbol}, but this checkout can't swap into it: ${deposit.reason}`
      : undefined;
  return (
    <>
      {lead}
      <DepositLine deposit={deposit} appName={appName} />
      {deposit.verdict === "thin-market" && !why ? <p className="checkout-note">{deposit.reason}</p> : null}
      {why ? <p className="checkout-note">{why}</p> : null}
      {swap?.error ? (
        <p className="checkout-error" role="alert">
          <Notice notice={swap.error} />
        </p>
      ) : null}
      {screen.short ? (
        <p className="checkout-note" role="alert">
          {shortSwapNotice({ ...screen.short, token: deposit })}
        </p>
      ) : null}
      {screen.terms ? <Terms terms={screen.terms} /> : null}
      {why ? (
        depositUsdc
      ) : (
        <>
          <Button variant="primary" onClick={on.swap}>
            {swap?.error === STALE_APPROVAL
              ? "Get a fresh price"
              : screen.terms
                ? "Approve swap"
                : `Swap into ${deposit.symbol} and deposit`}
          </Button>
          <Button variant="quiet" onClick={on.done}>
            Deposit the USDC instead
          </Button>
        </>
      )}
    </>
  );
}

/** The app's packs as Kasor's home shows its own: the type chips, the carousel, then the centred pack's name and price. */
function PackChoice({
  offers,
  wallet,
  seal,
  swaps,
  onPay,
  onPayWithToken,
  onConnect,
}: {
  offers: readonly OfferedPack[];
  wallet: ChoiceWallet;
  seal: { image: string; name: string } | undefined;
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
        sealImage={seal?.image}
        sealName={seal?.name}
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
              <Notice notice={screen.error} />
            </p>
          ) : null}
          {/* With no packs and an error, the error is why: the list was not read, so none is said to be off sale. */}
          {screen.packs.length === 0 && screen.error ? null : (
            <PackChoice
              offers={screen.packs}
              wallet={wallet}
              seal={screen.seal}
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
          {screen.error ? (
            <p className="checkout-error" role="alert">
              <Notice notice={screen.error} />
            </p>
          ) : null}
          <Button variant="primary" onClick={on.continueWaiting}>
            Continue with it
          </Button>
          <Button variant="quiet" size="text" className="checkout-skip" onClick={on.skipWaiting}>
            Not now
          </Button>
        </>
      );
    case "retry":
      return (
        <>
          <p role="status">
            {screen.message ??
              "We could not confirm your transaction. Check again to see if it went through."}
          </p>
          <Button variant="primary" disabled={screen.busy} onClick={on.checkAgain}>
            Check again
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
          {screen.facts === "reading" ? (
            <p className="checkout-note" aria-live="polite">
              Reading the Card's grade…
            </p>
          ) : screen.facts === "unread" ? (
            <p className="checkout-note">Its grade could not be read: it shows on the Card's label.</p>
          ) : screen.facts ? (
            <Facts facts={screen.facts} />
          ) : null}
          <p className="checkout-lead">
            {price ? `It sells for ${price} right now.` : "Reading what it sells for…"} Sell it to deposit in{" "}
            {appName}.
          </p>
          <DepositLine deposit={screen.deposit} appName={appName} />
          {screen.short ? (
            <p className="checkout-note" role="alert">
              {shortSwapNotice({
                ...screen.short,
                token: screen.deposit === "reading" ? undefined : screen.deposit,
              })}
            </p>
          ) : null}
          {screen.terms ? <Terms terms={screen.terms} /> : null}
          {screen.error ? (
            <p className="checkout-error" role="alert">
              <Notice notice={screen.error} />
            </p>
          ) : null}
          <Button
            variant="primary"
            onClick={on.sell}
            pending={screen.busy === "selling"}
            disabled={screen.busy !== undefined || price === undefined || screen.facts === "reading"}
          >
            {screen.busy === "selling"
              ? "Selling…"
              : screen.error === STALE_APPROVAL
                ? "Get a fresh price"
                : screen.terms
                  ? "Approve sale"
                  : price
                    ? `Sell and deposit ${price}`
                    : "Sell and deposit"}
          </Button>
          <Button
            variant="secondary"
            onClick={on.keep}
            pending={screen.busy === "keeping"}
            disabled={screen.busy !== undefined}
          >
            {screen.busy === "keeping" ? "Keeping…" : "Keep the Card"}
          </Button>
        </>
      );
    }
    case "review": {
      const reading = screen.facts === "reading";
      const facts = screen.facts === "reading" ? [] : screen.facts;
      const grade = factOf(facts, "Condition");
      const year = factOf(facts, "Year");
      const name =
        year && !screen.card.name.startsWith(year) ? `${year} ${screen.card.name}` : screen.card.name;
      return (
        <div className="checkout-review" aria-live="polite">
          <Button variant="quiet" size="text" className="checkout-review-skip" onClick={on.skipReview}>
            Skip
          </Button>
          {grade || reading ? (
            <p className="checkout-review-grade" aria-busy={reading}>
              <span>Condition</span>
              <strong>{grade ?? "…"}</strong>
            </p>
          ) : null}
          <Slab card={screen.card} />
          <h2 className="checkout-title">{name}</h2>
        </div>
      );
    }
    case "sold":
      return (
        <>
          <h2 className="checkout-title">Sold for {soldDollars(screen.amount)}</h2>
          <Slab card={screen.card} />
          <SoldInToken screen={screen} appName={appName} on={on} />
          {screen.returned ? (
            <Button variant="primary" onClick={on.done}>
              Back to {appName}
            </Button>
          ) : null}
        </>
      );
    case "kept":
      return (
        <>
          <h2 className="checkout-title">{screen.card.name} is yours</h2>
          <Slab card={screen.card} />
          <p className="checkout-lead">
            The Card is in your wallet. You can sell it or borrow against it on Kasor later.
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
