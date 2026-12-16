"use client";
import { useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { claimMemo } from "@/lib/tokenPack/claimMemo";
import { Button } from "../Button";
import { CopyButton } from "../developers/CopyButton";

/**
 * A token whose update authority is a Squads v4 vault: the multisig names the wallet that manages the page with one
 * memo, approved like any other Squads transaction. The wallet then hands Kasor the multisig and the signature.
 */
export function SquadsClaim({
  mint,
  wallet,
  vault,
  onClaim,
}: {
  mint: string;
  wallet: string;
  vault: string;
  /** Resolves to the words to show when Kasor refuses the memo; undefined once it accepts it. */
  onClaim: (squads: { multisig: string; signature: string }) => Promise<string | undefined>;
}) {
  const memo = claimMemo(mint, wallet);
  const [multisig, setMultisig] = useState("");
  const [signature, setSignature] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <section className="squads-claim" aria-labelledby="squads-claim-title">
      <h2 id="squads-claim-title">Run by a Squads multisig?</h2>
      <ol>
        <li>
          In Squads, propose a transaction from the vault {shortAddress(vault)} with one Memo instruction
          (Memo v2, the vault as its signer) holding exactly this text:
          <code>{memo}</code>
          <CopyButton text={memo} label="Copy memo" />
        </li>
        <li>Approve it to the multisig’s threshold and execute it.</li>
        <li>Paste the multisig’s address and the executed transaction’s signature.</li>
      </ol>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setMessage("");
          onClaim({ multisig: multisig.trim(), signature: signature.trim() })
            .then((words) => setMessage(words ?? ""))
            .catch(() => setMessage("Couldn't check the memo. Try again."))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Multisig address
          <input value={multisig} onChange={(e) => setMultisig(e.target.value)} autoComplete="off" />
        </label>
        <label>
          Transaction signature
          <input value={signature} onChange={(e) => setSignature(e.target.value)} autoComplete="off" />
        </label>
        <Button type="submit" disabled={busy || !multisig.trim() || !signature.trim()}>
          {busy ? "Checking the memo…" : "Check the memo"}
        </Button>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
