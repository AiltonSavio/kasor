// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { imageAt } from "@/app/token-pack/preview/theme";
import { PackFace } from "@/components/PackArt";
import { useTokenSeal } from "@/components/tokens/useTokenSeal";
import { createRoot } from "./helpers/dataRoot";

vi.mock("@/app/token-pack/preview/theme", () => ({
  imageAt: vi.fn().mockRejectedValue(new Error("Cannot read pixels")),
}));

function Wrapper({ image }: { image?: string }) {
  const seal = useTokenSeal(image);
  return <PackFace src="/pack.webp" price={25} sealPath={seal.path} sealImage={seal.image} />;
}

it("isolates seal requests from the cached header and prints the source icon if pixels are unavailable", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const image = "https://coin-images.coingecko.com/coins/images/1/large/frog.png?123";
  try {
    await act(async () => root.render(<Wrapper image={image} />));
    expect(imageAt).toHaveBeenCalledWith(image + "&kasor-seal=1");
    const icon = host.querySelector(".pack-face svg image");
    expect(icon?.getAttribute("href")).toBe(image);
    await act(async () => {
      icon?.dispatchEvent(new Event("error"));
    });
    expect(host.querySelector("svg image")).toBeNull();
    await act(async () => root.render(<Wrapper image={image + "4"} />));
    expect(host.querySelector("svg image")?.getAttribute("href")).toBe(image + "4");
    await act(async () => root.render(<Wrapper />));
    expect(host.querySelector("svg image")).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
