import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import {
  agentPrompt,
  checkoutGuideMarkdown,
  GUIDE,
  pageCode,
  serverCode,
} from "@/lib/developers/checkoutGuide";
import { CHECKOUT_DEMO, DEVELOPERS_CHECKOUT_MD, LLMS_TXT } from "@/lib/routes";
import { Button } from "../Button";
import { SiteHeader } from "../SiteHeader";
import { CopyButton } from "./CopyButton";
import "./developers.css";

/** The page for developers: what the checkout is and for whom, the one call, the server check, and the agent setup. */
export function DeveloperPage({ site }: { site: string }) {
  const prompt = agentPrompt(site);
  return (
    <div className="page">
      <SiteHeader />
      <main className="dev">
        <section className="dev-hero">
          <h1 className="dev-title">{GUIDE.title}</h1>
          <p className="dev-lead">{GUIDE.lead}</p>
          <div className="dev-actions">
            <Button variant="primary" href={CHECKOUT_DEMO}>
              Try the devnet demo
            </Button>
            <CopyButton text={checkoutGuideMarkdown(site)} label="Copy page" />
          </div>
          <p className="dev-note">{GUIDE.devnet}</p>
        </section>

        <section className="dev-agent" aria-labelledby="dev-agent-title">
          <h2 id="dev-agent-title" className="dev-h2">
            Build it with your agent
          </h2>
          <p className="dev-note">Paste one line into your coding agent.</p>
          <div className="dev-prompt">
            <code>{prompt}</code>
            <CopyButton text={prompt} label="Copy" variant="primary" />
          </div>
          <p className="dev-note">
            Also: <a href={DEVELOPERS_CHECKOUT_MD}>checkout.md</a> · <a href={LLMS_TXT}>llms.txt</a>
          </p>
        </section>

        <section className="dev-fit">
          <div>
            <h2 className="dev-h3">Who it suits</h2>
            <p>{GUIDE.suits}</p>
          </div>
          <div>
            <h2 className="dev-h3">Who it does not</h2>
            <p>{GUIDE.notSuits}</p>
          </div>
          <div>
            <h2 className="dev-h3">Your share</h2>
            <p>{GUIDE.share}</p>
          </div>
        </section>

        <section className="dev-code">
          <figure>
            <figcaption>One call, in your page</figcaption>
            <pre>
              <code>{pageCode(site)}</code>
            </pre>
          </figure>
          <figure>
            <figcaption>Check it on your server</figcaption>
            <pre>
              <code>{serverCode(site)}</code>
            </pre>
          </figure>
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
