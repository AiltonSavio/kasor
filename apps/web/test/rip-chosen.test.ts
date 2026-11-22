import { afterEach, describe, expect, it, vi } from "vitest";
import { CcError } from "../src/lib/cc";
import { emptyPackMessage, ripPack } from "../src/lib/flow";

const wallet = {
  name: "test",
  address: "2dAL1c2HuXeMxZseLR1J7QiuP4ANCWMU3N9eMukL7zow",
  signTransaction: async (tx: Uint8Array) => tx,
} as never;

afterEach(() => vi.unstubAllGlobals());

describe("ripping the chosen pack", () => {
  it("asks Collector Crypt for exactly the chosen machine, turbo off", async () => {
    const bodies: { packType: string; turbo: boolean }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ error: "Internal server error", details: "Machine is empty" }), {
          status: 500,
        });
      }),
    );
    await expect(ripPack(wallet, ["eipokemon_250"], () => undefined)).rejects.toBeInstanceOf(CcError);
    expect(bodies).toEqual([expect.objectContaining({ packType: "eipokemon_250", turbo: false })]);
  });

  it("when that machine is empty the error says so and no other machine is tried", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ details: "Machine is empty" }), { status: 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const error = await ripPack(wallet, ["onepiece_250"], () => undefined).catch((e) => e);
    expect(error).toBeInstanceOf(CcError);
    expect((error as CcError).machineEmpty).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("the plain message names the pack", () => {
    expect(emptyPackMessage("One Piece Pack")).toBe("The One Piece Pack just ran out. Choose another pack.");
  });
});
