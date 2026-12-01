// Ticket 46, second review: a signed transaction is forgotten only on evidence that it never landed. Everything else, a gateway
// 502 from our own RPC proxy included, leaves it pending for the chain to settle.
import {
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  SolanaError,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { ConfirmationUnknown, definitelyNotLanded, TransactionExpired } from "../src/lib/chain";
import { ON_CHAIN_FAILURE, SendMaybeLanded } from "../src/lib/rpcRetry";

const http = (statusCode: number) =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(),
    message: "Bad Gateway",
    statusCode,
  });

describe("a send that failed", () => {
  it("never landed when the RPC refused it in preflight, the chain failed it, or its blockhash expired", () => {
    const preflight = new SolanaError(
      SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
      {
        accounts: null,
        logs: [],
        returnData: null,
        unitsConsumed: 0n,
      } as never,
    );
    expect(definitelyNotLanded(preflight)).toBe(true);
    expect(definitelyNotLanded(new Error(ON_CHAIN_FAILURE))).toBe(true);
    expect(definitelyNotLanded(new TransactionExpired())).toBe(true);
  });

  it("may have landed after a gateway 502 or 504, a lost answer, an unknown confirmation or anything else", () => {
    expect(definitelyNotLanded(http(502))).toBe(false);
    expect(definitelyNotLanded(http(504))).toBe(false);
    expect(definitelyNotLanded(new SendMaybeLanded(new TypeError("Failed to fetch")))).toBe(false);
    expect(definitelyNotLanded(new ConfirmationUnknown("x"))).toBe(false);
    expect(definitelyNotLanded(new Error("something else"))).toBe(false);
  });
});
