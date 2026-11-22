import type { ReactNode } from "react";
import { formatUsdc } from "@/lib/money";
import { Badge } from "./Badge";
import { Floor } from "./Floor";
import { Ribbon } from "./Ribbon";

const STEPS = ["Rip a pack", "Borrow against the Card", "Trade, then reclaim or let it go"];

const RISKS = [
  "Collector Crypt's buyback is a promise. It can pause, run short of money or refuse a Card. If it does not pay, the Pool is not repaid and you keep the right to take your Card back by repaying.",
  "Collector Crypt can move, burn or freeze any Card, including one held for your loan. Nothing in our program can remove those powers.",
  "Jupiter's terms prohibit wallets in the United States, so the mainnet trade is not for US users.",
  "The program is unaudited and one admin key controls its settings, the Pool and upgrades. Caps keep the money at risk small.",
  "We trust our own service to state when a Card's buyback window ends.",
];

/** The start screen: top bar, hero with the three slabs, and the two sections the top bar links to. */
export function Home({
  bar,
  actions,
  yours,
  collect,
}: {
  bar: ReactNode;
  actions: ReactNode;
  yours?: ReactNode;
  /** Shown before the hero: the reason a Player came back. */
  collect?: ReactNode;
}) {
  return (
    <div className="home">
      <header className="topbar">
        <span className="wordmark">Card Margin</span>
        <nav className="links" aria-label="Sections">
          <a href="#how">How it works</a>
          <a href="#risks">Risks</a>
        </nav>
        {bar}
      </header>
      <main>
        {collect}
        <section className="hero">
          <div className="hero-text">
            <h1 className="headline">Risk the card, not your cash.</h1>
            <p className="lede">Pull a card. Borrow against its buyback. Trade SOL.</p>
          </div>
          <div className="hero-art">
            <Floor />
            <Ribbon />
            <picture>
              <source media="(min-width: 900px)" srcSet="/fan.webp" />
              <img
                className="fan"
                src="/fan-phone.webp"
                alt="Three graded trading cards standing on a grid"
              />
            </picture>
            <Badge className="hero-badge" label="Buyback Price" amount={formatUsdc(51_000_000n)} />
          </div>
          <div className="hero-actions">{actions}</div>
        </section>
        {yours}
        <section id="how" className="section">
          <h2 className="h2">How it works</h2>
          <ol className="steps">
            {STEPS.map((step, i) => (
              <li key={step} className="tile">
                <span className="step-n">{i + 1}</span> {step}
              </li>
            ))}
          </ol>
        </section>
        <section id="risks" className="section">
          <h2 className="h2">Risks</h2>
          <ul className="risks">
            {RISKS.map((risk) => (
              <li key={risk} className="tile">
                {risk}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
