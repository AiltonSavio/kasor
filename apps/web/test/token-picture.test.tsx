// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LogoLight } from "@/components/LitLight";
import { BattleLights } from "@/components/tokens/Battle";
import { MintLogo } from "@/components/tokens/MintHeader";
import { createRoot, type Root, withData } from "./helpers/dataRoot";

const image = "https://logos.example/bonk.jpg";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const picture = () => host.querySelector("img");
const fail = () => act(() => picture()?.dispatchEvent(new Event("error")));

it.each<[string, ReactNode]>([
  ["a token's logo", <MintLogo key="logo" image={image} />],
  ["the light of a logo", <LogoLight key="light" image={image} />],
  [
    "the light of a Battle",
    <BattleLights key="battle" near="mint" identities={{ mint: { symbol: "BONK", image } }} />,
  ],
])("%s asks again for a plain copy when the host refuses the shared one", (_, shown) => {
  act(() => root.render(withData(shown)));
  expect(picture()?.getAttribute("crossorigin")).toBe("anonymous");
  fail();
  expect(picture()?.getAttribute("src")).toBe(image);
  expect(picture()?.hasAttribute("crossorigin")).toBe(false);
  fail();
  expect(picture()).toBeNull();
});
