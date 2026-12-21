"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";
import { hexToRgb } from "@/lib/carousel";
import type { RipPayments } from "@/lib/checkoutRun/ripAttempt";
import { parseEntrance } from "@/lib/entrance";
import { accentFor, type Pack } from "@/lib/packs";
import { cardCheckoutPath } from "@/lib/routes";
import type { tokenSeal } from "@/lib/tokenMedallion";
import { type Published, pageLayout } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import { Button } from "../Button";
import { CheckoutNotice } from "../checkout/CheckoutNotice";
import { PackArt } from "../PackArt";
import { pressedPack } from "../pressedPack";
import { PlayTogether } from "../SplitCard";
import { ToastOf } from "../Toasts";
import { VaultStage } from "../VaultStage";
import { MintLogo } from "./MintHeader";
import { PackScreen } from "./PackScreen";
import { RecoveryBlock } from "./ShelfRecovery";
import { TokenShelf, useShelf } from "./TokenShelf";
import { useTokenCheckout } from "./useTokenCheckout";

const MISSING_PACK = "That Pack is no longer on this page.";

export function Shelf({
  catalogueFallback,
  header,
  payments,
  checkingMissing,
  mint,
  packs,
  seal,
  logo,
  page,
  pageFailed,
}: {
  catalogueFallback?: ReactNode;
  header?: ReactNode;
  payments: RipPayments;
  checkingMissing: boolean;
  page?: Published;
  pageFailed?: boolean;
  mint: string;
  packs: Pack[];
  seal: ReturnType<typeof tokenSeal>;
  /** The token's own logo, for the back row of a Pack's screen on a phone, where the token bar is put away. */
  logo?: string;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const entrance = parseEntrance(params.get("entrance"));
  // A row can select and press in the same event. Bridge only the selection until
  // Next commits replaceState. A new address always takes precedence.
  const [choice, setChoice] = useState<{ from: string; code: string }>();
  const query = params.toString();
  if (choice && choice.from !== query) setChoice(undefined);
  const selected = (choice?.from === query ? choice.code : params.get("pack")) ?? undefined;
  const missing = selected && !packs.some((pack) => pack.code === selected);
  const details = params.get("details") === "1" && !missing;
  const shelf = useShelf(packs, selected, details);
  const { pack } = shelf;
  const source = params.get("source") === "button" ? "button" : undefined;
  // On a Pack's own screen the address keeps saying so, with or without a checkout riding along.
  const checkout = useTokenCheckout({
    payments,
    mint,
    code: pack?.code ?? "",
    community: page && { page, source: source ?? "page" },
    session: params.get("session") ?? undefined,
    place: {
      resumeAt: (id) => window.history.replaceState(null, "", path(pack?.code, id, details)),
      land: (id, card) => {
        // The page under the Card goes back to the plain shelf; the Card's screen offers the checkout's choices.
        window.history.replaceState(null, "", path(pack?.code, null));
        router.push(cardCheckoutPath(card, id));
      },
      resume: (id, card) => router.replace(cardCheckoutPath(card, id)),
      drop: () => window.history.replaceState(null, "", path(params.get("pack") ?? undefined, null, details)),
      from: pressedPack,
      art: seal,
    },
  });
  /** The shelf's address; its checkout rides along, so a reload resumes it. */
  const path = (code?: string, session: string | null | undefined = checkout.id, showDetails = false) =>
    mintPath(mint, code, { entrance, source, session: session ?? undefined, details: showDetails });
  const choose = (code?: string) => window.history.replaceState(null, "", path(code));
  const open = (code: string) => path(code, null, true);
  const rows = !details && (page?.draft.layout === "Compare" || page?.draft.layout === "Gallery");
  const playTogether = pack && (
    <PlayTogether page={pageFailed ? "failed" : (page ?? null)} mint={mint} pack={pack} />
  );
  const rip = (
    <>
      <Button
        variant="primary"
        className="rip"
        sweep
        pending={checkout.pending}
        aria-label={pack && rows ? `${checkout.ripButton.label} · ${pack.name}` : undefined}
        disabled={checkout.ripButton.disabled}
        onClick={() => {
          if (!payments.current()) void checkout.rip();
        }}
      >
        {checkout.ripButton.label}
      </Button>
      {checkout.ripButton.hint && (
        <p className={checkout.ripButton.balanceHint ? "tk-note balance-hint" : "tk-note"} aria-live="polite">
          {checkout.ripButton.hint}
        </p>
      )}
    </>
  );
  const recoveryBlock = checkout.recoveries.map((recovery) => (
    <RecoveryBlock key={recovery.signature ?? recovery.name} recovery={recovery} />
  ));
  return (
    <>
      {checkout.tokenPaySheet}
      {!header && recoveryBlock}
      <CheckoutNotice
        notice={
          checkout.recoveries.some((recovery) => recovery.text === checkout.notice)
            ? undefined
            : checkout.notice
        }
      />
      {catalogueFallback ??
        (!packs.length ? (
          !checkingMissing && <p>{selected ? MISSING_PACK : "No Packs are on sale right now."}</p>
        ) : details ? (
          pack ? (
            <PackScreen
              pack={pack}
              back={path(pack.code)}
              mark={<MintLogo key={logo} image={logo} size={28} />}
              rip={
                <>
                  {rip}
                  {playTogether}
                </>
              }
              art={
                <VaultStage className="pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
                  <div className="pack-page-art">
                    <PackArt pack={pack} {...seal} priority="high" accent={accentFor(pack.price)} />
                  </div>
                </VaultStage>
              }
            />
          ) : (
            <>
              <p role="status">This Pack is no longer on sale.</p>
              <Button variant="secondary" href={path()}>
                Back to Packs
              </Button>
            </>
          )
        ) : (
          <>
            {missing && !checkingMissing && <ToastOf words={MISSING_PACK} kind="warning" />}
            <TokenShelf
              blocked={checkout.blockedFor}
              missingChoice={!!missing}
              key={`${page?.id}.${page?.revision}`}
              layout={pageLayout(page?.draft.layout)}
              header={header}
              recovery={header && recoveryBlock}
              actionFor={checkout.actionFor}
              busy={checkout.pending}
              selectNow={(code) => {
                if (checkout.pending || payments.current()) return false;
                flushSync(() => setChoice({ from: query, code }));
                choose(code);
                return true;
              }}
              shelf={shelf}
              seal={seal}
              choose={choose}
              open={open}
              onOpen={(code) => router.push(open(code))}
              rip={rip}
              playTogether={playTogether}
            />
          </>
        ))}
    </>
  );
}
