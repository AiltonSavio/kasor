import { describe, expect, it } from "vitest";
import { colorsProblem, imageSize, readLook } from "../src/protocol";
import { IMAGES } from "./images";

const image = (file: keyof typeof IMAGES, type = file.split(".").pop()?.replace("jpg", "jpeg")) =>
  `data:image/${type};base64,${IMAGES[file]}`;

describe("how an App's window looks, as its server sets it", () => {
  it("reads a look and leaves out what it does not set", () => {
    const look = {
      colors: { accent: "#7c5cff" },
      packImage: image("mark.png"),
      cardBack: image("mark.webp"),
      ribbon: "hide",
      reveal: "review",
    };
    expect(readLook(look)).toEqual({ ok: true, look });
    expect(readLook(undefined)).toEqual({ ok: true, look: {} });
    expect(readLook({ reveal: "none" })).toEqual({ ok: true, look: { reveal: "none" } });
  });

  it("refuses an unknown field or value, naming the allowed ones", () => {
    expect(readLook({ reveal: "fade" })).toEqual({
      ok: false,
      error: 'look.reveal must be "rip", "review" or "none", not "fade"',
    });
    expect(readLook({ ribbon: true })).toEqual({
      ok: false,
      error: 'look.ribbon must be "show" or "hide", not true',
    });
    expect(readLook({ font: "serif" })).toEqual({
      ok: false,
      error: '"font" is not part of a look: its fields are colors, packImage, cardBack, ribbon and reveal',
    });
    expect(readLook({ colors: { accent: "violet" } })).toEqual({
      ok: false,
      error: 'look.colors.accent must be a colour as #rrggbb, not "violet"',
    });
    expect(readLook({ colors: { border: "#ffffff" } })).toEqual({
      ok: false,
      error: '"border" is not a colour of a look: they are accent, background and text',
    });
    expect(readLook("rip")).toEqual({
      ok: false,
      error: 'look must be an object such as {"reveal": "review"}',
    });
  });

  it("takes a PNG, WebP or JPEG as a data URL, and reads its size from its own bytes", () => {
    expect(imageSize(image("mark.png"))).toEqual({ ok: true, width: 64, height: 64 });
    expect(imageSize(image("mark.jpg"))).toEqual({ ok: true, width: 64, height: 64 });
    expect(imageSize(image("mark.webp"))).toEqual({ ok: true, width: 64, height: 64 });
    expect(imageSize(image("lossless.webp"))).toEqual({ ok: true, width: 40, height: 30 });
  });

  it("refuses an image that is not a small still PNG, WebP or JPEG", () => {
    const refused = (raw: string) => {
      const read = readLook({ packImage: raw });
      return read.ok ? undefined : read.error;
    };
    expect(refused("https://example.com/logo.png")).toBe(
      "look.packImage must be a PNG, WebP or JPEG data URL (data:image/png;base64,...)",
    );
    expect(refused(image("mark.png", "svg+xml"))).toBe(
      "look.packImage must be a PNG, WebP or JPEG data URL (data:image/png;base64,...)",
    );
    expect(refused(image("mark.png", "jpeg"))).toBe(
      "look.packImage says it is a JPEG but its bytes are not one",
    );
    expect(refused(image("wide.png"))).toBe("look.packImage is 1025 by 8 pixels: at most 1024 by 1024");
    expect(refused(image("tall.jpg"))).toBe("look.packImage is 8 by 1100 pixels: at most 1024 by 1024");
    expect(refused(image("wide.webp"))).toBe("look.packImage is 1200 by 4 pixels: at most 1024 by 1024");
    expect(refused(image("moving.png"))).toBe("look.packImage moves: give a still image");
    expect(refused(image("moving.webp"))).toBe("look.packImage moves: give a still image");
    expect(refused("data:image/png;base64,AAAAA")).toBe("look.packImage is not whole base64");
    expect(refused("data:image/png;base64,AAA=A")).toBe(
      "look.packImage must be a PNG, WebP or JPEG data URL (data:image/png;base64,...)",
    );
    expect(refused(`data:image/png;base64,${"A".repeat(90_000)}`)).toBe(
      "look.packImage is 67500 bytes: at most 65536",
    );
  });

  it("refuses colours a player could not read: the price, the words and the Sell button", () => {
    expect(colorsProblem({ accent: "#7c5cff", background: "#0b0b12", text: "#f4f4f8" })).toBeUndefined();
    expect(colorsProblem({ accent: "#7c5cff", background: "#0b0b12", text: "#20202a" })).toBe(
      "text on background is 1.2:1: it needs 4.5:1 to be read",
    );
    expect(colorsProblem({ accent: "#0b0b12", background: "#0b0b12", text: "#f4f4f8" })).toBe(
      "accent against background is 1:1: the Sell button's words need 4.5:1",
    );
    expect(colorsProblem({ accent: "#3a3a8a", background: "#0b0b12", text: "#f4f4f8" })).toMatch(
      /^accent against background is \d/,
    );
    expect(readLook({ colors: { accent: "#0b0b12", background: "#0b0b12", text: "#f4f4f8" } })).toEqual({
      ok: false,
      error: "look.colors: accent against background is 1:1: the Sell button's words need 4.5:1",
    });
  });
});
