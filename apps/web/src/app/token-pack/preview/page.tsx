"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { SiteHeader } from "@/components/SiteHeader";

import {
  CreatorEntryView,
  DisconnectedEntry,
  type MintLookup,
  mintLookup,
} from "@/components/tokens/CreatorEntryView";
import { SquadsDelegation } from "@/components/tokens/SquadsDelegation";
import { useWallet } from "@/components/WalletContext";
import { appearanceRead } from "@/lib/data/appearance";
import {
  type Access,
  accessWords,
  cachedAccess,
  checkAccess,
  checkedDesign,
  delegateWithSquads,
  signsForAccess,
} from "@/lib/data/community";
import { creatorHoldingsRead } from "@/lib/data/tokenVerdicts";
import { mintFromText } from "@/lib/tokenPack/mintFromText";
import type { AppWallet } from "@/lib/wallet/types";

import { Draft } from "./Editor";
import "./preview.css";

export default function Preview() {
  const { wallet } = useWallet();
  return wallet ? <Connected key={wallet.address} wallet={wallet} /> : <DisconnectedEntry />;
}
function Connected({ wallet }: { wallet: AppWallet }) {
  const client = useQueryClient();
  const report = useQuery(
    creatorHoldingsRead(
      wallet.address,
      typeof navigator === "undefined" ? "en-US" : navigator.language || "en-US",
    ),
  );
  const tokens = report.data?.tokens ?? [];
  const [text, setText] = useState("");
  const [mint, setMint] = useState("");
  const [invalid, setInvalid] = useState(false);
  const candidate = mintFromText(text);
  const selected = tokens.find((t) => t.mint === candidate);
  const lookup = useMintLookup(selected ? undefined : candidate);
  const [access, setAccess] = useState<Access | "checking" | "asking">();
  const version = useRef(0);
  async function verify(next: string, retry = false, open = false) {
    const id = ++version.current;
    setAccess(signsForAccess(client, wallet, next) ? "asking" : "checking");
    const decision = await checkAccess(client, wallet, next, retry);
    if (version.current !== id) return;
    setAccess(decision);
    if (open && decision === "approved") setMint(next);
  }
  function change(value: string, immediate = false) {
    const next = mintFromText(value);
    version.current++;
    setText(value);
    setInvalid(false);
    setAccess(next ? cachedAccess(client, wallet, next) : undefined);
    if (next && immediate) void verify(next);
  }
  return (
    <main className="page token-studio">
      <SiteHeader />
      {mint ? (
        <Draft
          mint={mint}
          approved={access === "approved"}
          token={selected}
          initial={checkedDesign(client, wallet, mint)}
        />
      ) : (
        <CreatorEntryView
          ready
          pack="live"
          text={text}
          onText={change}
          onPick={(value) => change(value, true)}
          lookup={selected ? { state: "found", mint: selected.mint, token: selected } : lookup}
          invalid={invalid}
          onPreview={(next) => {
            setInvalid(!next);
            if (!next || access === "checking" || access === "asking") return;
            if (!candidate) setText(next);
            if (!access || access === "approved") void verify(next, false, true);
          }}
          access={access && accessWords(access)}
          after={
            typeof access === "object" && access.vault && candidate ? (
              <SquadsDelegation
                key={candidate}
                mint={candidate}
                wallet={wallet.address}
                vault={access.vault}
                onClaim={async (squads) => {
                  const result = await delegateWithSquads(client, wallet, candidate, squads);
                  if (result === "approved") setAccess(result);
                  else return accessWords(result);
                }}
              />
            ) : undefined
          }
          retryAccess={access === "failed" && candidate ? () => void verify(candidate, true) : undefined}
          tokens={tokens}
          status={report.data ? "ready" : report.isError ? "failed" : "loading"}
          retry={() => void report.refetch()}
        />
      )}
    </main>
  );
}

/** The token details for the field's mint, read once typing has paused: a mint typed by hand is valid one letter early. */
function useMintLookup(mint: string | undefined): MintLookup {
  const [settled, settle] = useState(mint);
  useEffect(() => {
    const timer = setTimeout(() => settle(mint), 400);
    return () => clearTimeout(timer);
  }, [mint]);
  const current = settled === mint ? mint : undefined;
  const read = useQuery({ ...appearanceRead(current ?? ""), enabled: !!current });
  return mintLookup(mint, current ? read : { isError: false });
}
