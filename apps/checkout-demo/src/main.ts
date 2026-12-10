import { type CheckoutResult, openPackCheckout, readCheckoutReturn } from "@kasor/checkout";

const balanceEl = document.getElementById("balance") as HTMLElement;
const noteEl = document.getElementById("note") as HTMLElement;
const button = document.getElementById("pack") as HTMLButtonElement;

const usd = (baseUnits: string) =>
  `$${(Number(BigInt(baseUnits)) / 1_000_000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const config = (await (await fetch("/api/config")).json()) as {
  kasorUrl: string;
  app: string;
  balance: string;
};
balanceEl.textContent = usd(config.balance);

/** Asks this app's server, which reads the session from Kasor with its key: the window's word is never credited. */
async function settle(result: CheckoutResult) {
  if (result.status === "failed") {
    noteEl.textContent = result.error ?? "The checkout could not open.";
    return;
  }
  if (!result.session || result.status === "closed") {
    noteEl.textContent = "The checkout was closed. Nothing was deposited.";
    return;
  }
  const res = await fetch("/api/settle", {
    method: "POST",
    body: JSON.stringify({ session: result.session }),
  });
  const answer = (await res.json()) as {
    state?: string;
    credited?: string;
    balance?: string;
    error?: string;
  };
  if (!res.ok || !answer.balance) {
    noteEl.textContent = answer.error ?? "The deposit could not be checked.";
    return;
  }
  balanceEl.textContent = usd(answer.balance);
  noteEl.textContent =
    answer.credited && answer.credited !== "0"
      ? `Deposited ${usd(answer.credited)}, the amount Kasor verified on chain.`
      : answer.state === "kept"
        ? "You kept the Card. Nothing was deposited."
        : "Nothing was deposited.";
}

button.addEventListener("click", () => {
  noteEl.textContent = "";
  button.disabled = true;
  void openPackCheckout({
    app: config.app,
    kasorUrl: config.kasorUrl,
    returnUrl: `${location.origin}/`,
    session: async () => {
      const res = await fetch("/api/session", { method: "POST" });
      const answer = (await res.json()) as { session?: string; error?: string };
      if (!answer.session) throw new Error(answer.error ?? "The checkout could not open.");
      return answer.session;
    },
  })
    .then(settle)
    .finally(() => {
      button.disabled = false;
    });
});

const returned = readCheckoutReturn();
if (returned) void settle(returned);
