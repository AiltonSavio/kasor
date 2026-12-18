import { PULL_NOTICE } from "./pullNotice";
/** The names the Terms use. The vault that holds the Cards is described by its role, never named (its partner terms). */
export type TermsNames = {
  product: string;
  operator: string;
  email: string;
  venue: string;
};

export type TermsSection = { heading: string; paragraphs: string[]; link?: { text: string; href: string } };

import { feeOf, PACK_FEE_BPS } from "../server/checkout/fees";
import { blockedPlacesInWords } from "./blockedPlaces";
import { DECLARED_LIMITS, type LoanTerms } from "./borrow";
import { EMAIL_ON } from "./emailOn";
import { formatUsdc } from "./money";
import { type Offered, offeredOn } from "./siteOffers";
import { PHYSICAL_CARD_GUIDE } from "./vaultPartner";

/** The fee inside every Pack's price, and the worked example the Terms give for it. */
const FEE_PCT = PACK_FEE_BPS / 100;
const EXAMPLE_PRICE = 25_000_000n;
const EXAMPLE_FEE = feeOf(EXAMPLE_PRICE, PACK_FEE_BPS).packFee;

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

export function mainnetTerms(
  n: TermsNames,
  {
    offered = offeredOn("mainnet"),
    emailOn = EMAIL_ON,
    limits = DECLARED_LIMITS,
  }: { offered?: Offered; emailOn?: boolean; limits?: LoanTerms } = {},
): TermsSection[] {
  const lending = offered.lending;
  const unbacked = ["the vault", "any token's team", ...(offered.perps ? [n.venue] : [])];
  return [
    {
      heading: "Who runs this",
      paragraphs: [
        `${n.product} is run by ${n.operator}, an individual ("the operator"). There is no company behind it. You can write to ${n.email}.`,
        `${n.product} is operated independently. It is not endorsed, audited or guaranteed by ${unbacked.slice(0, -1).join(", ")} or by ${unbacked.at(-1)}, and ${unbacked.length > 2 ? "none" : "neither"} is responsible for it.`,
      ],
    },
    {
      heading: "What a token Pack is",
      paragraphs: [
        `The Cards are held by our vault partner, an independent company that is not ${n.product} and not the operator ("the vault"). It sells each Pack, opens it, keeps the physical graded Card in its vault and pays the buyback when a Card is sold back.${lending ? "" : ` ${n.product} never holds a Card or your payment.`}`,
        "The Card you pull is sent to your wallet as a token that stands for the physical Card. The vault keeps the powers over it listed under Risks.",
        "To have the physical Card shipped to you, follow the vault's guide: it burns the token and ships the Card, and you pay the shipping.",
        `A token's page is set up by whoever manages it. They choose its Packs and its look; ${n.product} runs the Packs.`,
        PULL_NOTICE,
      ],
      link: { text: "How to have a Card shipped", href: PHYSICAL_CARD_GUIDE },
    },
    ...(lending
      ? [
          {
            heading: "What a Loan is",
            paragraphs: [
              `When you borrow, you borrow USDC from a pool against your Card. The lender is ${n.operator}, not the vault${offered.perps ? ` and not ${n.venue}` : ""}.`,
              "Your Card moves into a custody account that only the program can move. While you owe nothing you can take it back at any time.",
              `You can borrow at most ${limits.maxDrawBps / 100}% of the buyback price shown to you, and the Loan is capped.`,
            ],
          },
        ]
      : []),
    {
      heading: "What it costs",
      paragraphs: [
        "You pay the Pack's price shown on Rip. Nothing is added on top.",
        `The Pack Fee, the operator's share, is inside that price: a Pack's Cards are worth ${100 - FEE_PCT}% of its price on average, and the other ${FEE_PCT}% is the fee. On a ${formatUsdc(EXAMPLE_PRICE)} Pack the Cards average ${formatUsdc(EXAMPLE_PRICE - EXAMPLE_FEE)} and the fee is ${formatUsdc(EXAMPLE_FEE)}.`,
        "The vault owes the operator half of the fee once the Pack is opened, and the other half only if its Card is sold back. If the Pack was opened from a token's page that has an owner, half of what the operator is owed goes to that owner. Selling a Card back adds no fee of ours: the sale pays the buyback price shown.",
        ...(lending
          ? [`A fee of ${limits.feeBps / 100}% of the amount you borrow, charged when you borrow.`]
          : []),
        "A swap pays its route's own fees and the network's fee in SOL. Selling a Card for a token is a swap of its own, with its own fees.",
        ...(offered.perps ? [`${n.venue} charges its own trading fees on your trade.`] : []),
        "The amounts on screen when you approve are the ones that apply; if they are not what you expect, do not approve.",
      ],
    },
    ...(lending
      ? [
          {
            heading: "The Deadline, the last hour and what happens after",
            paragraphs: [
              "Every Loan has a Deadline, shown before you borrow. Before it you can repay and take the Card back, or give up the Card yourself.",
              "At the Deadline anyone may sell the Card to the vault at its buyback price. The pool keeps what you owe and the rest is yours: it goes to your wallet, or waits in your Claim account until you collect it.",
              "In the last hour before the buyback window ends, anyone may sell the Card at any price the vault offers that repays the Loan. You may then receive less than the borrow sheet showed.",
              "If the vault does not buy the Card back and you do not repay, then seven days after the buyback window ends (and at least ten days after you borrowed, whichever is later) the Card becomes the operator's and you receive nothing more, whatever the Card is worth. This can happen through no fault of yours, for example if the vault cannot pay or our automatic sale is down.",
            ],
          },
        ]
      : []),
    {
      heading: "If a Pack is not opened",
      paragraphs: [
        `Paying and opening are two steps. If your payment goes through and the Pack is not opened, ${n.product}'s server keeps trying to open it for two hours, and the app shows where it stands.`,
        `If it is still not opened, the vault refunds the payment automatically: from 2 hours 10 minutes after the Pack was created, on its next hourly run, to the token account that paid. If you closed that account, the refund is not automatic: write to ${n.email} with your payment's link.`,
      ],
    },
    {
      heading: "Who may not use it",
      paragraphs: [
        `People in these places may not use ${n.product}, and the app is closed there: ${blockedPlacesInWords()}.`,
        ...(offered.perps ? [`${n.venue}'s terms also prohibit people in the United States.`] : []),
        `Nor may anyone on a sanctions list, or anyone for whom using ${n.product} would break the law where they live.`,
      ],
    },
    {
      heading: "Other terms that apply",
      paragraphs: [
        `The vault's own terms apply to the Pack, the Card, its buyback and its shipping, and a swap route's own terms apply to a swap${offered.perps ? `. ${n.venue}'s own terms apply to your trade` : ""}. Read them. Nothing here changes them.`,
      ],
    },
    ...(lending
      ? [
          {
            heading: "Loan limits",
            paragraphs: [
              `A Loan is capped at ${formatUsdc(limits.maxLoan)} and all Loans together at ${formatUsdc(limits.maxOutstanding)}. These limits can change, and the admin can change them without an upgrade.`,
            ],
          },
        ]
      : []),
    {
      heading: "Privacy",
      paragraphs: [
        `${n.product} asks for no name and no account. It reads your wallet address, which is public on the chain.`,
        ...(lending && emailOn
          ? [
              `When you borrow you may leave an email address. It is optional. It is sent to our server with your borrow request and kept there for that Loan only; your browser does not store it. We use it once: for one message if the automatic sale of your Card did not go through, saying what is owed, the date the Card becomes the operator's, and what you can do. The address is deleted when the Loan closes. We do not use it for marketing and do not share it.`,
            ]
          : []),
        `Questions about your data: ${n.email}.`,
      ],
    },
  ];
}

export type Risk = { title: string; text: string };
export type RiskGroup = { id: "packs" | "loans" | "trade"; heading: string; risks: Risk[] };

/** What can go wrong, by role: a token Pack's risks always, a Loan's and a trade's only where the site offers them. */
export function riskGroups(n: TermsNames, offered: Offered): RiskGroup[] {
  const packs: RiskGroup = {
    id: "packs",
    heading: "Token Packs",
    risks: [
      {
        title: "The buyback is a promise",
        text: "The vault, our partner that holds the Cards, pays the buyback. It can pause it, run short of money or refuse a Card, and then you cannot sell that Card back at the price shown.",
      },
      {
        title: "The vault can move or freeze a Card",
        text: `It can move, burn or freeze any Card it issued, including one in your wallet. Nothing in ${n.product} can stop or undo that.`,
      },
      {
        title: "Most Cards are worth less than the Pack",
        text: "A Pack's price is above what most of its Cards are worth: a few rare Cards lift the average. The Card you pull can be worth much less than you paid.",
      },
      {
        title: "A refund for an unopened Pack is slow",
        text: `If a paid Pack is not opened, its refund comes from the vault, not from ${n.product}, more than two hours after you paid.`,
      },
      {
        title: "A token's price moves",
        text: "Between the quote and the swap a token's price can move. The quote is taken again when you press, so the amounts your wallet asks you to approve can differ from the ones shown before; they are the ones that apply. A swap goes through only within 1% of that quote, spending up to 1% more of the token or receiving up to 1% less; if the price moves further, it does not go through.",
      },
      {
        title: "A swap can fail",
        text: "If a swap fails, the sale still stands and you keep its USDC. You can swap it later or keep it. If a Pack's payment fails after the swap that was to pay for it, the swap's USDC stays in your wallet.",
      },
      {
        title: "A creator's page can change",
        text: `Whoever manages a token's page can change its Packs, its look and what it offers at any time. A Pack you paid for and a Card you hold stay yours. ${PULL_NOTICE}`,
      },
    ],
  };
  const loans: RiskGroup = {
    id: "loans",
    heading: "If you borrow",
    risks: [
      {
        title: "An unpaid buyback leaves the Loan open",
        text: "If the vault does not pay the buyback, the pool is not repaid and you keep the right to take your Card back by repaying.",
      },
      {
        title: "The Card can become the operator's",
        text: "If the vault does not buy the Card back and you do not repay, the Card becomes the operator's: seven days after the buyback window ends, and at least ten days after you borrowed, you receive nothing more, whatever the Card is worth. This can happen through no fault of yours.",
      },
      {
        title: "The pool comes first in the last hour",
        text: "In the last hour before the buyback window ends anyone may sell the Card at any price that repays the Loan, and you may receive less than the borrow sheet showed.",
      },
      {
        title: "USDC sent to a custody account is not a repayment",
        text: "It reduces no debt, and it goes to the Player of whichever Loan next collects it, who may be someone else.",
      },
      {
        title: "A transfer rule can change",
        text: "Some Cards can only be moved under a transfer rule that the vault, or the company that publishes the rule, can change at any time. If a change stopped our program from moving your Card, you could not take it back, repay to get it back or give it up until the change was undone, and the dates of your Loan would not wait: once it is undone, a Card whose grace period has ended can become ours at once.",
      },
      {
        title: "USDC can be frozen",
        text: "The USDC issuer can freeze an account. A frozen pool, custody or Claim account blocks the payment that passes through it.",
      },
      {
        title: "Only the vault's signature ties a Card to the vault",
        text: "For most Cards the program pins no card collection: it lends only against a buyback price that the vault signed for that Card. For a Card held under a transfer rule, it also requires the Card to belong to the vault's verified collection.",
      },
      {
        title: "The caps can rise",
        text: "The admin can raise the Loan caps without an upgrade, up to hard limits of $500 per Loan and $5,000 in total.",
      },
      {
        title: "We state when the window ends",
        text: "We trust our own service to state when a Card's buyback window ends.",
      },
    ],
  };
  const trade: RiskGroup = {
    id: "trade",
    heading: "If you trade",
    risks: [
      {
        title: "A trade can lose all you borrowed",
        text: "A trade can lose the whole amount you borrowed. The Card is then what you have left, and you can keep it only by repaying the Loan.",
      },
      {
        title: "Not for the United States",
        text: `${n.venue}'s terms prohibit people in the United States, so the trade is not for US users.`,
      },
    ],
  };
  return [packs, ...(offered.lending ? [loans] : []), ...(offered.perps ? [trade] : [])];
}
