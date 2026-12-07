import { generateKeyPairSigner } from "@solana/kit";
import * as token from "@solana-program/token";
import { describe, expect, it } from "vitest";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "../src/tokenAccount";

describe("a token account's address, without the token program's client", () => {
  it("is the address the token program's client derives, bump included", async () => {
    expect(TOKEN_PROGRAM_ADDRESS).toBe(token.TOKEN_PROGRAM_ADDRESS);
    for (let i = 0; i < 4; i++) {
      const [owner, mint] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
      const seeds = { owner: owner.address, mint: mint.address, tokenProgram: TOKEN_PROGRAM_ADDRESS };
      expect(await findAssociatedTokenPda(seeds)).toEqual(await token.findAssociatedTokenPda(seeds));
    }
  });
});
