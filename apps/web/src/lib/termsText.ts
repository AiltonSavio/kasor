// The mainnet Terms and Risks, as text. DRAFT for Ailton to read (ticket 27). The names the text uses come in as one object, so the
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

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Whether the Terms page may be shown. A mainnet build shows it only when the operator's name and a contact email are
 * set AND the text has been approved (`TERMS_APPROVED`): the page names the person who lends the money, and it must not
 * go live as a draft. A build made on purpose to preview the draft (`preview`) may show it unapproved. Devnet keeps its
 * sandbox page whatever is set.
 */
export function termsAvailable(input: {
  network: "devnet" | "mainnet";
  operatorName: string;
  operatorEmail: string;
  approved: boolean;
  preview: boolean;
}): boolean {
  if (input.network !== "mainnet") return true;
  const named = input.operatorName.trim().length > 0 && EMAIL_SHAPE.test(input.operatorEmail.trim());
  return named && (input.approved || input.preview);
}

/** The lines above the Terms: a note that it is a draft, only while the text is not approved. */
export function termsIntro(approved: boolean): string[] {
  return approved ? [] : ["Draft: not yet read by the operator."];
}

/** The Terms for a Player on mainnet, in plain words. */
export function mainnetTerms(n: TermsNames): TermsSection[] {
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
        "You can borrow at most 75% of the buyback price shown to you, and the Loan is capped.",
      ],
    },
    {
      heading: "What it costs",
      paragraphs: [
        "A fee of 1% of the amount you borrow, charged when you borrow.",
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
      heading: "Not audited, and capped",
      paragraphs: [
        "The program has not been audited by an outside firm. One admin key controls its settings, the pool and upgrades.",
        "To keep the money at risk small, a Loan is capped at $200 and all Loans together at $1,000. These limits can change, and the admin can change them without an upgrade.",
      ],
    },
    {
      heading: "Privacy",
      paragraphs: [
        `${n.product} asks for no name and no account. It reads your wallet address, which is public on the chain.`,
        `When you borrow you may leave an email address. It is optional. It is sent to our server with your borrow request and kept there for that Loan only; your browser does not store it. We use it once: for one message if the automatic sale of your Card did not go through, saying what is owed, the date the Card becomes the operator's, and what you can do. The address is deleted when the Loan closes. We do not use it for marketing and do not share it.`,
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
    "The USDC issuer can freeze an account. A frozen pool, custody or Claim account blocks the payment that passes through it.",
    `Only ${n.vault}'s signature ties a Card to ${n.vault}. The program pins no card collection: it lends only against a buyback price that ${n.vault} signed for that Card.`,
    "The admin can raise the Loan caps without an upgrade, up to hard limits of $500 per Loan and $5,000 in total.",
    "The program is unaudited and one admin key controls its settings, the pool and upgrades. The caps keep the money at risk small.",
    "We trust our own service to state when a Card's buyback window ends.",
    `There is no partnership with ${n.vault}. ${n.product} is operated independently, uses only what ${n.vault} publishes, and is not endorsed by it.`,
  ];
}
