"use client";

import { type KeyboardEvent, useEffect, useId, useReducer, useRef } from "react";
import {
  accountMenuReducer,
  copyFromMenu,
  initialMenu,
  menuFocusTarget,
  shortAddress,
} from "@/lib/accountMenu";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { CARDS, POSITIONS } from "@/lib/routes";
import { usePresence } from "@/lib/usePresence";
import { Button } from "./Button";
import { IntentLink } from "./IntentLink";
import { useToast } from "./Toasts";
import { useWallet } from "./WalletContext";

const menuItems = (root: HTMLElement | null) => [
  ...(root?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
];

export function AccountMenu({ address, defaultOpen = false }: { address: string; defaultOpen?: boolean }) {
  const { chooseWallet, openAccount } = useWallet();
  const toast = useToast();
  const [menu, dispatch] = useReducer(
    accountMenuReducer,
    defaultOpen ? { ...initialMenu, open: true } : initialMenu,
  );
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const { present, closing } = usePresence(menu.open, 120);

  const close = (refocus: boolean) => {
    dispatch({ type: "close" });
    if (refocus) button.current?.focus();
  };

  useEffect(() => {
    if (!menu.open) return;
    menuItems(root.current)[0]?.focus();
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) dispatch({ type: "close" });
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menu.open]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!menu.open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close(true);
      return;
    }
    if (e.key === "Tab") {
      dispatch({ type: "close" });
      return;
    }
    const list = menuItems(root.current);
    const target = menuFocusTarget(e.key, list.indexOf(document.activeElement as HTMLElement), list.length);
    if (target === undefined) return;
    e.preventDefault();
    list[target]?.focus();
  };

  const copy = async () => {
    close(true);
    await copyFromMenu(address, navigator.clipboard, { toast, showAddress: () => openAccount(true) });
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys are handled for the menu inside it
    <div className="account-menu" ref={root} onKeyDown={onKeyDown}>
      <Button
        ref={button}
        size="chip"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-controls={menu.open ? id : undefined}
        aria-label={`Account ${shortAddress(address)}`}
        onClick={() => dispatch({ type: menu.open ? "close" : "open" })}
      >
        {shortAddress(address)}
      </Button>
      {present ? (
        <div className={closing ? "menu closing" : "menu"} role="menu" id={id} aria-label="Account">
          <IntentLink href={CARDS} role="menuitem" className="menu-item" onClick={() => close(false)}>
            Your Cards
          </IntentLink>
          {!networkHides(NETWORK, "predictions") && (
            <IntentLink href={POSITIONS} role="menuitem" className="menu-item" onClick={() => close(false)}>
              Your positions
            </IntentLink>
          )}
          <button type="button" role="menuitem" className="menu-item" onClick={copy}>
            Copy address
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              close(false);
              openAccount();
            }}
          >
            Balance and funds
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              close(false);
              chooseWallet(undefined);
            }}
          >
            Disconnect
          </button>
        </div>
      ) : null}
    </div>
  );
}
