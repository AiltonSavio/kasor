import { type CheckoutResult, type Deposit, openPackCheckout, readCheckoutReturn } from "@kasor/checkout";
import { readSwitches, SWITCH_NAMES, SWITCHES, type Switches } from "./look";

const balanceEl = document.getElementById("balance") as HTMLElement;
const noteEl = document.getElementById("note") as HTMLElement;
const button = document.getElementById("pack") as HTMLButtonElement;
const lookEl = document.getElementById("look") as HTMLElement;
const LOOK_KEY = "demo-perps:look";

/** The switches as this browser left them, one radio group each; the server turns them into the session's look. */
const switches: Switches = readSwitches(saved());

function saved(): unknown {
  try {
    return JSON.parse(localStorage.getItem(LOOK_KEY) ?? "null");
  } catch {
    return null;
  }
}
for (const name of SWITCH_NAMES) {
  const group = document.createElement("fieldset");
  const legend = document.createElement("legend");
  legend.textContent = name;
  group.append(legend);
  for (const value of SWITCHES[name]) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.checked = switches[name] === value;
    input.addEventListener("change", () => {
      (switches as Record<string, string>)[name] = value;
      localStorage.setItem(LOOK_KEY, JSON.stringify(switches));
    });
    label.append(input, ` ${value}`);
    group.append(label);
  }
  lookEl.append(group);
}

const usd = (baseUnits: string) =>
  `$${(Number(BigInt(baseUnits)) / 1_000_000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function depositAmount({ amount, decimals }: Deposit) {
  const units = BigInt(amount);
  const one = 10n ** BigInt(decimals);
  const fraction = (units % one).toString().padStart(decimals, "0").replace(/0+$/, "");
  return (units / one).toLocaleString("en-US") + (fraction ? `.${fraction}` : "");
}

const config = (await (await fetch("/api/config")).json()) as {
  kasorUrl: string;
  balance: string;
};
balanceEl.textContent = usd(config.balance);

/**
 * Asks this app's server, which claims the session from Kasor with its key and credits what Kasor verified on chain.
 * Any result naming a session is checked, closed included: a Player may close the window after their sale.
 */
async function credit(result: CheckoutResult) {
  if (!result.session) {
    noteEl.textContent =
      result.status === "failed"
        ? (result.error ?? "The checkout could not open.")
        : "The checkout was closed. Nothing was deposited.";
    return;
  }
  const res = await fetch("/api/credit", {
    method: "POST",
    body: JSON.stringify({ session: result.session }),
  });
  const answer = (await res.json()) as {
    state?: string;
    credited?: string;
    swapUnverified?: true;
    deposit?: Deposit;
    balance?: string;
    error?: string;
  };
  if (!res.ok || !answer.balance) {
    noteEl.textContent = answer.error ?? "The deposit could not be checked.";
    return;
  }
  if (answer.swapUnverified) {
    noteEl.textContent =
      "The swap into SOL could not be confirmed. Check your wallet; no other swap is made for this sale.";
    return;
  }
  balanceEl.textContent = usd(answer.balance);
  noteEl.textContent =
    answer.credited && answer.credited !== "0"
      ? answer.deposit
        ? `Deposited ${depositAmount(answer.deposit)} SOL.`
        : `Deposited ${usd(answer.credited)}.`
      : answer.state === "kept"
        ? "You kept the Card. Nothing was deposited."
        : "Nothing was deposited.";
}

button.addEventListener("click", () => {
  noteEl.textContent = "";
  button.disabled = true;
  void openPackCheckout({
    kasorUrl: config.kasorUrl,
    session: async () => {
      const res = await fetch("/api/session", {
        method: "POST",
        body: JSON.stringify({ look: switches }),
      });
      const answer = (await res.json()) as { session?: string; error?: string };
      if (!answer.session) throw new Error(answer.error ?? "The checkout could not open.");
      return answer.session;
    },
  })
    .then(credit)
    .finally(() => {
      button.disabled = false;
    });
});

const returned = readCheckoutReturn();
if (returned) void credit(returned);
