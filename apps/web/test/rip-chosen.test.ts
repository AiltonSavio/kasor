import { afterEach, describe, expect, it, vi } from "vitest";
import { CcError, parseGeneratePack, parseOpenPack } from "../src/lib/cc";
import { nextInCategory, refusalMessage, ripPack } from "../src/lib/flow";
import { candidates, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const wallet = {
  name: "test",
  address: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
  signTransaction: async (tx: Uint8Array) => tx,
} as never;

afterEach(() => vi.unstubAllGlobals());

describe("ripping the chosen pack", () => {
  it("asks the server for exactly the chosen machine at the price shown", async () => {
    const bodies: { packType: string; price: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ error: "Internal server error", details: "Machine is empty" }), {
          status: 500,
        });
      }),
    );
    await expect(
      ripPack(wallet, { code: "eipokemon_250", price: 250, offer: "as shown" }, () => undefined),
    ).rejects.toBeInstanceOf(CcError);
    expect(bodies).toEqual([
      expect.objectContaining({ packType: "eipokemon_250", price: "250000000", network: "devnet" }),
    ]);
  });

  it("when that machine is empty the error says so and no other machine is tried", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ details: "Machine is empty" }), { status: 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const error = await ripPack(
      wallet,
      { code: "onepiece_250", price: 250, offer: "as shown" },
      () => undefined,
    ).catch((e) => e);
    expect(error).toBeInstanceOf(CcError);
    expect((error as CcError).machineEmpty).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("a rip the machine refuses: no money moves, the Player reads why and is offered the next pack", () => {
  for (const [details, kind] of [
    ["Machine is empty", "empty"],
    ["Machine is low", "empty"],
    ["Machine is off", "off"],
  ] as const) {
    it(`"${details}" stops before the wallet is asked to sign or anything is submitted`, async () => {
      const urls: string[] = [];
      const signTransaction = vi.fn(async (tx: Uint8Array) => tx);
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          urls.push(String(url));
          return new Response(JSON.stringify({ error: "Internal server error", details }), { status: 500 });
        }),
      );
      const error = await ripPack(
        { ...(wallet as object), signTransaction } as never,
        { code: "pokemon_250", price: 250, offer: "as shown" },
        () => undefined,
      ).catch((e) => e);
      expect(error).toBeInstanceOf(CcError);
      expect((error as CcError).refusal).toBe(kind);
      expect(signTransaction).not.toHaveBeenCalled();
      expect(urls.every((u) => u.includes("generatePack"))).toBe(true);
    });
  }

  it("says the pack sold out or is paused, never a raw error", () => {
    expect(refusalMessage("empty", "One Piece Pack")).toBe("This One Piece Pack just sold out.");
    expect(refusalMessage("off", "One Piece Pack")).toBe("This One Piece Pack is paused for now.");
  });

  it("offers the next pack of the same category: the next price up, else the nearest below, never itself", () => {
    const list = candidates(parseMachines(machines));
    const onePiece = list.filter((p) => p.category.id === "onepiece");
    const from = onePiece[1];
    const next = nextInCategory(list, from?.code ?? "");
    expect(next?.category.id).toBe("onepiece");
    expect(next?.code).not.toBe(from?.code);
    expect(next?.code).toBe(onePiece[2]?.code);
    const last = onePiece.at(-1);
    expect(nextInCategory(list, last?.code ?? "")?.code).toBe(onePiece.at(-2)?.code);
    expect(nextInCategory([], "x")).toBeUndefined();
  });
});

describe("only generatePack's answer is a refusal, because only it comes before the payment (QA review 4)", () => {
  const empty = { error: "Internal server error", details: "Machine is empty" };
  const catchError = (run: () => unknown) => {
    try {
      run();
    } catch (e) {
      return e as CcError;
    }
    throw new Error("did not throw");
  };

  it("generatePack answering 'machine is empty' is a refusal", () => {
    expect(catchError(() => parseGeneratePack(500, empty)).refusal).toBe("empty");
  });

  it("openPack answering 'machine is empty' after the payment is not, so the Player never reads 'just sold out'", () => {
    const error = catchError(() => parseOpenPack(500, empty));
    expect(error.refusal).toBeUndefined();
    expect(error.machineEmpty).toBe(false);
  });
});
