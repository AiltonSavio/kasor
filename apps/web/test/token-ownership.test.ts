import { expect, it } from "vitest";
import { tokenAccess } from "@/server/tokenPack/ownership";
import type { Rpc } from "@/server/tokenVerdicts";
import {
  account,
  bytes,
  classic,
  initialized,
  pump,
  syntheticClassic,
  token22,
} from "./helpers/chainOwnership";
import { address, ana, ben, draft } from "./helpers/tokenCreator";

const owner = address(ben),
  mint = draft.mint;
const rows = () => syntheticClassic(mint, owner);
/** Answers the first read with `value` and any second read (the pool) with nothing. */
const answer =
  (value: unknown[]): Rpc =>
  async (_, params) => ({
    value: (params[0] as string[]).length === value.length ? value : (params[0] as string[]).map(() => null),
  });
const ownsToken = async (rpc: Rpc, wallet: string, m: string, entry = false) =>
  (await tokenAccess("mainnet", rpc, wallet, m, { entry })).allowed;
const check = (value: unknown[], wallet = owner) => ownsToken(answer(value), wallet, mint);
it("reads synthetic Metaplex authority only on the correct classic mint", async () => {
  expect(await check(rows())).toBe(true);
  expect(await check(rows(), address(ana))).toBe(false);
  expect(await check(syntheticClassic(owner, owner))).toBe(false);
  for (const wallet of ["11111111111111111111111111111111", "1nc1nerator11111111111111111111111111111111"]) {
    expect(await check(syntheticClassic(mint, wallet), wallet)).toBe(false);
  }
  const r = rows();
  r[0] = account(classic, Buffer.alloc(355));
  expect(await check(r)).toBe(false);
});
it("reads synthetic Token-2022 TLV metadata and ignores external Metaplex", async () => {
  const r = rows();
  const data = Buffer.concat([
    initialized,
    Buffer.alloc(83),
    Buffer.of(1, 18, 0, 64, 0),
    Buffer.alloc(64),
    Buffer.of(19, 0, 80, 0),
    bytes(owner),
    bytes(mint),
    Buffer.alloc(16),
  ]);
  r[1] = account(token22, data);
  expect(await check(r)).toBe(true);
  r[1] = account(token22, data.subarray(0, -1));
  expect(await check(r)).toBe(false);
});
it.each([
  [false, classic],
  [false, token22],
  [true, classic],
] as const)("reads synthetic IDL curve completed=%s for %s", async (done, program) => {
  const r = rows();
  r[2] = null;
  r[1] = account(program, initialized);
  const curve = Buffer.concat([
    Buffer.of(23, 183, 248, 55, 96, 216, 172, 96),
    Buffer.alloc(40),
    Buffer.of(Number(done)),
    bytes(owner),
    Buffer.alloc(125),
  ]);
  for (const [p, data, yes] of [
    [pump, curve, true],
    [classic, curve, false],
    [pump, curve.subarray(0, 80), false],
    [pump, Buffer.alloc(206), false],
  ] as const) {
    r[3] = account(p, data);
    expect(await check(r)).toBe(yes);
  }
  r[3] = null;
  expect(await check(r)).toBe(false);
});
it("derives fixture addresses", async () => {
  const output: unknown[] = [];
  for (const m of [
    "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump",
    "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    "CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump",
  ])
    await ownsToken(
      async (_, p) => {
        output.push((p[0] as string[]).slice(2, 4));
        return { value: (p[0] as string[]).map(() => null) };
      },
      owner,
      m,
    );
  expect(output).toEqual([
    ["FDZZbyY9XGpL3CNKUZxLk3wFTTQYL3TkDiDzqxrizcPN", "HYdTodMngpgXxJAMxqiN5E8p1SMzTy24eNM2Y3yWpuj2"],
    ["CEWMtxBsVw74vtRfCkue8eqvuvrqujcHkn4nwoZeEhwj", "7MGA7X5irivK4gTJVNbHwrSS31jYtRwC8ybW6Q2utTAd"],
    ["9XQ1xyaxP4ALeRbzj9Rm9KByCuwcLjf5yJ4nbyKLxG5u", "TBHe5tJnuT4CQbHorJ1uVdfUoaYGPKgfCpiv2jgesVN"],
    ["5XupC6FAqqFECx4vTpfGLcF9aTKNdBRFGg18GM8w1DoB", "5JH9u8yJ9WBcH8PfoMLxo6JKafJ1J44n3zQqGz9Ti5ET"],
  ]);
});
it("caches the entry only and rejects a PDA", async () => {
  let current = owner;
  const rpc = async () => ({ value: syntheticClassic(mint, current) });
  expect(await ownsToken(rpc, owner, mint, true)).toBe(true);
  current = mint;
  expect(await ownsToken(rpc, owner, mint, true)).toBe(true);
  expect(await ownsToken(rpc, owner, mint)).toBe(false);
  const pda = "7MGA7X5irivK4gTJVNbHwrSS31jYtRwC8ybW6Q2utTAd";
  expect(await check(syntheticClassic(mint, pda), pda)).toBe(false);
});
