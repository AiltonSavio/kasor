import type { CSSProperties } from "react";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import {
  agentPrompt,
  checkoutGuideMarkdown,
  GUIDE,
  pageCode,
  serverCode,
} from "@/lib/developers/checkoutGuide";
import { formatUsdc } from "@/lib/money";
import { CHECKOUT_DEMO, DEVELOPERS_CHECKOUT_MD, LLMS_TXT } from "@/lib/routes";
import { SAMPLE_CARD } from "@/lib/sampleCard";
import { Button } from "../Button";
import { CheckoutView } from "../checkout/CheckoutView";
import { SiteHeader } from "../SiteHeader";
import { CodeBlock } from "./CodeBlock";
import { CopyButton } from "./CopyButton";
import "./developers.css";

/** The demo app, as the checkout window draws it: its name and its own colours, not Kasor's. */
const DEMO_APP = { name: "Demo Perps", theme: { accent: "#7c5cff", background: "#0b0b12", text: "#f4f4f8" } };
/** What the Card in the picture sells for: the $31 of the lead. */
const EXAMPLE_SALE = 31_000_000n;

/** The checkout window itself, at its Card: on a phone alone, on a wide screen as a popup over the demo app. */
function CheckoutShown() {
  return (
    <figure
      className="dev-show"
      role="img"
      aria-label={`Kasor's checkout window over ${DEMO_APP.name}, at a ${SAMPLE_CARD.name} that sells for ${formatUsdc(EXAMPLE_SALE)}.`}
    >
      <div className="dev-show-stage" inert aria-hidden="true">
        <div
          className="dev-app"
          style={
            {
              "--app-accent": DEMO_APP.theme.accent,
              "--app-bg": DEMO_APP.theme.background,
              "--app-text": DEMO_APP.theme.text,
            } as CSSProperties
          }
        >
          <p className="dev-app-bar">
            <span className="dev-app-dots" />
            {DEMO_APP.name}
          </p>
          <div className="dev-app-body">
            <p className="dev-app-name">{DEMO_APP.name}</p>
            <div className="dev-app-card">
              <p className="dev-app-label">Account balance</p>
              <p className="dev-app-balance">$1,000</p>
            </div>
            <div className="dev-app-card">
              <p className="dev-app-title">Deposit</p>
              <p className="dev-app-label">Open a trading card pack, sell the Card and deposit the USDC.</p>
              <span className="dev-app-button">Deposit with a pack</span>
            </div>
          </div>
        </div>
        <div className="dev-window">
          <CheckoutView
            asPicture
            app={DEMO_APP}
            network="devnet"
            screen={{
              kind: "reveal",
              card: { address: "sample", name: SAMPLE_CARD.name, imageUrl: SAMPLE_CARD.imageUrl },
              buyback: EXAMPLE_SALE,
              alwaysSell: false,
            }}
          />
        </div>
      </div>
    </figure>
  );
}

/** A tile's worked figure: two labelled amounts and the sign between them. */
function WorkedSum({ sum }: { sum: (typeof GUIDE)["suitsSum" | "notSuitsSum"] }) {
  return (
    <p className="dev-sum">
      <span>
        <small>{sum.from[0]}</small>
        {sum.from[1]}
      </span>
      <span aria-hidden="true">{sum.sign}</span>
      <span>
        <small>{sum.to[0]}</small>
        {sum.to[1]}
      </span>
    </p>
  );
}

/** The page for developers: what the checkout is, the window itself, three steps with their code, and who it suits. */
export function DeveloperPage({ site }: { site: string }) {
  const prompt = agentPrompt(site);
  return (
    <div className="page">
      <SiteHeader />
      <main className="dev">
        <section className="dev-hero">
          <div className="dev-hero-words">
            <h1 className="dev-title">{GUIDE.title}</h1>
            <p className="dev-lead">{GUIDE.lead}</p>
            <div className="dev-actions">
              <Button variant="primary" href={CHECKOUT_DEMO}>
                Try the devnet demo
              </Button>
              <CopyButton text={checkoutGuideMarkdown(site)} label="Copy page" />
            </div>
            <p className="dev-note">{GUIDE.devnet}</p>
          </div>
          <CheckoutShown />
        </section>

        <ol className="dev-steps">
          <li>
            <h2 className="dev-h2">Paste one line into your coding agent</h2>
            <CodeBlock code={prompt} plain />
            <p className="dev-note">
              <a href={DEVELOPERS_CHECKOUT_MD}>checkout.md</a> · <a href={LLMS_TXT}>llms.txt</a>
            </p>
          </li>
          <li>
            <h2 className="dev-h2">Add the button</h2>
            <CodeBlock code={pageCode(site)} />
          </li>
          <li>
            <h2 className="dev-h2">Credit the sale on your server</h2>
            <CodeBlock code={serverCode(site)} foldFrom="// POST /api/kasor-credit" />
          </li>
        </ol>

        <section className="dev-fit">
          <div className="dev-tile">
            <h2 className="dev-h3">Who it suits</h2>
            <p>{GUIDE.suits}</p>
            <WorkedSum sum={GUIDE.suitsSum} />
          </div>
          <div className="dev-tile">
            <h2 className="dev-h3">Who it does not</h2>
            <p>{GUIDE.notSuits}</p>
            <WorkedSum sum={GUIDE.notSuitsSum} />
          </div>
          <div className="dev-tile">
            <h2 className="dev-h3">Your share</h2>
            <p className="dev-share">
              <span className="dev-share-amount">{GUIDE.shareShown.amount}</span> {GUIDE.shareShown.on}
            </p>
            <p>{GUIDE.shareShown.line}</p>
          </div>
        </section>

        <p className="dev-note dev-credit">
          Token prices and checks:{" "}
          <a href={ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
            {ATTRIBUTION.text}
          </a>
        </p>
      </main>
    </div>
  );
}
