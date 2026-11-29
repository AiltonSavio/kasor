// The mainnet Terms and Risks, as text, approved by Ailton on 2026-11-24 (ticket 27). The names the text uses come in as one object, so the
// product's name, the operator and the companies named can each be changed in one place (`lib/operator.ts`).

export type TermsNames = {
  /** The product's working name, until ticket 17 picks one. */
  product: string;
  /** The operator's full name: an individual, not a company. */
  operator: string;
  /** The contact email. */
  email: string;
  /** The company that vaults the Cards and buys them back. Plain text only: no logo, no machine graphics. */
  vault: string;
  /** The venue that fills the perp trade. */
  venue: string;
};

export type TermsSection = { heading: string; paragraphs: string[] };

import { DECLARED_LIMITS, type Limits } from "./borrow";
import { EMAIL_ON } from "./emailOn";
import { formatUsdc } from "./money";

/** The Config's figures the Terms state: the network's declared Config (`NETWORKS` in lib/config), the guide's first paint. */
type TermsLimits = Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan" | "maxOutstanding">;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Whether the Terms page may be shown. A mainnet build shows it only when the operator's name and a contact email are
 * set AND the text is approved (`TERMS_APPROVED`): the page names the person who lends the money. Devnet keeps its
 * sandbox page whatever is set.
 */
export function termsAvailable(input: {
  network: "devnet" | "mainnet";
  operatorName: string;
  operatorEmail: string;
  approved: boolean;
}): boolean {
  if (input.network !== "mainnet") return true;
  const named = input.operatorName.trim().length > 0 && EMAIL_SHAPE.test(input.operatorEmail.trim());
  return named && input.approved;
}

/** The Terms for a Player on mainnet, in plain words. */
export function mainnetTerms(
  n: TermsNames,
  emailOn: boolean = EMAIL_ON,
  limits: TermsLimits = DECLARED_LIMITS,
): TermsSection[] {
  return [
    {
      heading: "Who runs this",
      paragraphs: [
        `${n.product} is run by ${n.operator}, an individual ("the operator"). There is no company behind it. You can write to ${n.email}.`,
        `${n.product} is operated independently. It is not endorsed, audited or guaranteed by ${n.vault} or ${n.venue}.`,
      ],
    },
    {
      heading: "What a Loan is",
      paragraphs: [
        `When you borrow, you borrow USDC from a pool against your Card. The lender is ${n.operator}, not ${n.vault} and not ${n.venue}.`,
        "Your Card moves into a custody account that only the program can move. While you owe nothing you can take it back at any time.",
        `You can borrow at most ${limits.maxDrawBps / 100}% of the buyback price shown to you, and the Loan is capped.`,
      ],
    },
    {
      heading: "What it costs",
      paragraphs: [
        `A fee of ${limits.feeBps / 100}% of the amount you borrow, charged when you borrow.`,
        `On packs from machines the operator has adopted from ${n.vault}, there is a Pack Fee of 2% of the pack's price in total: half is taken when the pack is bought, and the other half only if its Card is sold back to ${n.vault}. On a $50 pack that is $0.50 when you buy it, and another $0.50 if the Card is sold back.`,
        `${n.venue} charges its own trading fees on your trade. The amounts on the borrow sheet when you approve are the ones that apply; if they are not what you expect, do not approve.`,
      ],
    },
    {
      heading: "The Deadline, the last hour and what happens after",
      paragraphs: [
        "Every Loan has a Deadline, shown before you borrow. Before it you can repay and take the Card back, or give up the Card yourself.",
        `At the Deadline anyone may sell the Card to ${n.vault} at its buyback price. The pool keeps what you owe and the rest is yours: it goes to your wallet, or waits in your Claim account until you collect it.`,
        `In the last hour before the buyback window ends, anyone may sell the Card at any ${n.vault} price that repays the Loan. You may then receive less than the borrow sheet showed.`,
        `If ${n.vault} does not buy the Card back and you do not repay, then seven days after the buyback window ends (and at least ten days after you borrowed, whichever is later) the Card becomes the operator's and you receive nothing more, whatever the Card is worth. This can happen through no fault of yours, for example if ${n.vault} cannot pay or our automatic sale is down.`,
      ],
    },
    {
      heading: "Who may not use it",
      paragraphs: [
        `People in the United States may not use ${n.product}: ${n.venue}'s terms prohibit wallets there, and the whole app is closed to the United States.`,
        "People in South Korea may not use the prediction-market choice.",
      ],
    },
    {
      heading: "Other terms that apply",
      paragraphs: [
        `${n.venue}'s own terms apply to your trade, ${n.vault}'s own terms apply to the pack, the Card and its buyback, and the terms of the prediction market apply to a bet. Read them. Nothing here changes them.`,
      ],
    },
    {
      heading: "Loan limits",
      paragraphs: [
        `A Loan is capped at ${formatUsdc(limits.maxLoan)} and all Loans together at ${formatUsdc(limits.maxOutstanding)}. These limits can change, and the admin can change them without an upgrade.`,
      ],
    },
    {
      heading: "Privacy",
      paragraphs: [
        `${n.product} asks for no name and no account. It reads your wallet address, which is public on the chain.`,
        ...(emailOn
          ? [
              `When you borrow you may leave an email address. It is optional. It is sent to our server with your borrow request and kept there for that Loan only; your browser does not store it. We use it once: for one message if the automatic sale of your Card did not go through, saying what is owed, the date the Card becomes the operator's, and what you can do. The address is deleted when the Loan closes. We do not use it for marketing and do not share it.`,
            ]
          : []),
        `Questions about your data: ${n.email}.`,
      ],
    },
  ];
}

/** The risks a mainnet Player is told, in plain words (the spec's list, rewritten for mainnet). */
export function MAINNET_RISKS(n: TermsNames): string[] {
  return [
    `${n.vault}'s buyback is a promise. It can pause, run short of money or refuse a Card. If it does not pay, the pool is not repaid and you keep the right to take your Card back by repaying.`,
    `${n.vault} can move, burn or freeze any Card, including one held for your Loan. Nothing in our program can remove those powers.`,
    `If ${n.vault} does not buy the Card back and you do not repay, the Card becomes the operator's: seven days after the buyback window ends, and at least ten days after you borrowed, you receive nothing more, whatever the Card is worth. This can happen through no fault of yours.`,
    "In the last hour before the buyback window ends the pool comes first: anyone may sell the Card at any price that repays the Loan, and you may receive less than the borrow sheet showed.",
    "A trade can lose the whole amount you drew. The Card is then what you have left, and you can keep it only by repaying the Loan.",
    `${n.venue}'s terms prohibit wallets in the United States, so the app is not for US users.`,
    "USDC sent to a Card's custody account is not a repayment: it reduces no debt, and it goes to the Player of whichever Loan next collects it, who may be someone else.",
    `Some Cards can only be moved under a transfer rule that ${n.vault}, or the company that publishes the rule, can change at any time. If a change stopped our program from moving your Card, you could not take it back, repay to get it back or give it up until the change was undone, and the dates of your Loan would not wait: once it is undone, a Card whose grace period has ended can become ours at once.`,
    "The USDC issuer can freeze an account. A frozen pool, custody or Claim account blocks the payment that passes through it.",
    `Only ${n.vault}'s signature ties a Card to ${n.vault}. For most Cards the program pins no card collection: it lends only against a buyback price that ${n.vault} signed for that Card. For a Card held under a transfer rule, it also requires the Card to belong to ${n.vault}'s verified collection.`,
    "The admin can raise the Loan caps without an upgrade, up to hard limits of $500 per Loan and $5,000 in total.",
    "We trust our own service to state when a Card's buyback window ends.",
    `There is no partnership with ${n.vault}. ${n.product} is operated independently, uses only what ${n.vault} publishes, and is not endorsed by it.`,
  ];
}
