import { describe, expect, it } from "vitest";
import {
  getMarket,
  getOrderStatus,
  getPositions,
  postClaim,
  postExecute,
  postOrder,
} from "../src/lib/predict/api";
import { buildOrderRequest } from "../src/lib/predict/order";
import build from "./fixtures/predict-order-build-full.json";

const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const f = (r: () => Response | Promise<Response>) => (async () => r()) as unknown as typeof fetch;
const request = buildOrderRequest({
  owner: "Hk8L4ScWRYhtEbTcZDVfPwuAA1hqQaK7ShqH2ZKEShab",
  choice: {
    eventId: "e",
    title: "t",
    kind: "sports",
    closeTime: 1n,
    options: [{ marketId: "m", label: "l", yesPriceUsd: 500000n, noPriceUsd: null, closeTime: 1n }],
    fill: "keeper",
    minOrder: 5_000_000n,
    maxOrder: null,
  },
  option: { marketId: "m", label: "l", yesPriceUsd: 500000n, noPriceUsd: null, closeTime: 1n },
  side: "yes",
  amount: 5_000_000n,
});

describe("the calls to the prediction API", () => {
  it("postOrder returns the parsed order, the refusal with its kind, and a try-again for an unreadable answer or no network", async () => {
    expect(
      (
        await postOrder(
          request,
          f(() => res(200, build)),
        )
      ).ok,
    ).toBe(true);
    const refused = await postOrder(
      request,
      f(() => res(400, { code: "INSUFFICIENT_FUNDS" })),
    );
    expect(refused).toMatchObject({ ok: false, refusal: { kind: "not-enough-usdc" } });
    expect(
      await postOrder(
        request,
        f(() => res(200, { nothing: true })),
      ),
    ).toMatchObject({ ok: false, refusal: { kind: "try-again" } });
    expect(
      await postOrder(
        request,
        f(() => {
          throw new Error("offline");
        }),
      ),
    ).toMatchObject({ ok: false, refusal: { kind: "try-again" } });
  });

  it("getOrderStatus reads the status and reads anything else as pending", async () => {
    expect(
      await getOrderStatus(
        "o",
        f(() => res(200, { status: "filled" })),
      ),
    ).toBe("filled");
    expect(
      await getOrderStatus(
        "o",
        f(() => res(400, { error: "no order history found" })),
      ),
    ).toBe("pending");
    expect(
      await getOrderStatus(
        "o",
        f(() => {
          throw new Error("offline");
        }),
      ),
    ).toBe("pending");
  });

  it("getPositions keeps the positions it can read and skips the rest", async () => {
    const good = {
      pubkey: "p",
      marketId: "m",
      isYes: true,
      contractsMicro: "1000000",
      marketMetadata: { status: "open", result: null },
    };
    const list = await getPositions(
      "owner",
      f(() => res(200, { data: [good, { broken: true }, null] })),
    );
    expect(list).toHaveLength(1);
    expect(list[0].pubkey).toBe("p");
    expect(
      await getPositions(
        "owner",
        f(() => res(200, { data: "x" })),
      ),
    ).toEqual([]);
    await expect(
      getPositions(
        "owner",
        f(() => res(500, {})),
      ),
    ).rejects.toThrow();
  });

  it("getMarket reads the price, the close and the result, with zero as no price", async () => {
    const m = await getMarket(
      "m",
      f(() =>
        res(200, {
          status: "closed",
          closeTime: 1796000400,
          result: "no",
          pricing: { buyYesPriceUsd: 560000, buyNoPriceUsd: 0 },
        }),
      ),
    );
    expect(m).toEqual({
      open: false,
      closeTime: 1796000400n,
      yesPriceUsd: 560000n,
      noPriceUsd: null,
      result: "no",
    });
    await expect(
      getMarket(
        "m",
        f(() => res(404, {})),
      ),
    ).rejects.toThrow();
  });

  it("postClaim returns the transaction or the API's message", async () => {
    expect(
      await postClaim(
        "p",
        "o",
        f(() => res(200, { transaction: "AQ==" })),
      ),
    ).toEqual({ ok: true, transaction: "AQ==" });
    expect(
      await postClaim(
        "p",
        "o",
        f(() => res(400, { message: "Market not settled yet" })),
      ),
    ).toEqual({ ok: false, status: 400, message: "Market not settled yet" });
  });

  it("postExecute needs a Success status, a signature and no error", async () => {
    expect(
      await postExecute(
        "tx",
        {},
        f(() => res(200, { status: "Success", signature: "S", error: null })),
      ),
    ).toEqual({ ok: true, signature: "S" });
    expect(
      await postExecute(
        "tx",
        {},
        f(() => res(200, { status: "Failed", error: "x" })),
      ),
    ).toMatchObject({ ok: false });
    expect(
      await postExecute(
        "tx",
        {},
        f(() => res(200, { status: "Success", signature: "S", error: "late" })),
      ),
    ).toMatchObject({ ok: false });
    expect(
      await postExecute(
        "tx",
        {},
        f(() => {
          throw new Error("offline");
        }),
      ),
    ).toMatchObject({ ok: false });
  });
});
