/** A checkout session as Kasor's window sees it: the server builds it, the window draws it. */

export type CheckoutTheme = { accent: string; background: string; text: string };
export type CheckoutCard = { address: string; name: string; imageUrl: string | null };
export type SessionState = "opened" | "paid" | "revealed" | "sold" | "kept" | "abandoned";

export type WindowSession = {
  id: string;
  state: SessionState;
  app: { id: string; name: string; theme: CheckoutTheme; depositToken?: string };
  packs: string[];
  alwaysSell: boolean;
  returnUrl: string;
  wallet?: string;
  pack?: { code: string; price?: string; signature: string | null };
  card?: CheckoutCard;
  sale?: { signature: string; amount: string };
  salePending?: string;
  /** The sale's USDC swapped into the app's deposit token, as read from the chain. */
  swap?: { signature: string; mint: string; amount: string; decimals: number };
  continuedIn?: string;
};

/** An earlier session of the same app whose pack this wallet paid for and has not finished. */
export type Waiting = { id: string; state: "paid" | "revealed"; card?: CheckoutCard };
