import { beforeEach, describe, expect, it } from "vitest";
import { createCheckoutRoutes } from "@/server/checkout/routes";
import { createCheckoutSessions } from "@/server/checkout/session";
import { ANA, current, FROG, ok, publicWorld, purchase, reserveFor } from "./helpers/checkout";

const DAY = 86_400_000;

let world: ReturnType<typeof publicWorld>;
let sessions: ReturnType<typeof createCheckoutSessions>;
beforeEach(() => {
  world = publicWorld();
  sessions = createCheckoutSessions(world.depsOf());
});
const read = async (id: string) => {
  const view = sessions.read(await current(sessions, id));
  if (!("kind" in view)) expect.fail("Expected a public session");
  return view;
};
const reserved = async () => {
  const { id } = ok(await sessions.openPublic({ destination: FROG, wallet: ANA })).session;
  await reserveFor(
    () => sessions,
    () => world.w,
  )(id, "pokemon_25", "p1");
  return id;
};

describe("Ana's payment that may have landed", () => {
  it("stays her checkout's payment however long the chain takes to answer", async () => {
    const id = await reserved();
    world.w.purchases.set("p1", purchase({ payment: "accepted", hold: "used", signature: "Pay1" }));
    world.w.now += 3 * DAY;

    expect(await read(id)).toMatchObject({ state: "opened", confirming: { code: "pokemon_25" } });
    expect(ok(await sessions.ofWallet(ANA)).sessions).toMatchObject([
      { id, confirming: { code: "pokemon_25" } },
    ]);
  });

  it("lets go of the checkout once the chain proves the payment did not land", async () => {
    const id = await reserved();
    world.w.purchases.set("p1", purchase({ payment: "expired", hold: "used", signature: "Pay1" }));
    world.w.now += 3 * DAY;

    expect(await read(id)).toMatchObject({ state: "abandoned" });
    expect(ok(await sessions.ofWallet(ANA)).sessions).toEqual([]);
  });

  it("is not known, rather than unpaid, while its purchase record cannot be read", async () => {
    const routes = createCheckoutRoutes(world.depsOf());
    const get = async (path: string) => {
      const response = await routes.handle(new Request(`https://kasor.test/api/checkout/sessions${path}`));
      return {
        status: response.status,
        ...((await response.json()) as { code?: string; session?: unknown }),
      };
    };
    const id = await reserved();
    world.w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay1" }));
    expect(await get(`/${id}`)).toMatchObject({ status: 200, session: { state: "paid" } });
    world.w.purchases.delete("p1");
    world.w.now += 3 * DAY;

    expect(await get(`/${id}`)).toMatchObject({ status: 503, code: "PURCHASE_UNREAD" });
  });

  it("leaves a checkout whose record cannot be read out of her list without losing the others", async () => {
    await reserved();
    world.w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay1" }));
    const { id } = ok(await sessions.openPublic({ destination: FROG, wallet: ANA })).session;
    await reserveFor(
      () => sessions,
      () => world.w,
    )(id, "pokemon_50", "p2");
    world.w.purchases.set(
      "p2",
      purchase({ payment: "paid", hold: "used", signature: "Pay2", packType: "pokemon_50" }),
    );
    world.w.purchases.delete("p1");

    expect(ok(await sessions.ofWallet(ANA)).sessions.map((s) => s.id)).toEqual([id]);
  });

  it("keeps its checkout from taking another Pack while its record cannot be read", async () => {
    const id = await reserved();
    world.w.purchases.set("p1", purchase({ payment: "paid", hold: "used", signature: "Pay1" }));
    world.w.purchases.delete("p1");
    world.w.purchases.set("p2", purchase());

    expect(await sessions.beforeReserve(id, "pokemon_25", ANA)).toMatchObject({ code: "PURCHASE_UNREAD" });
    expect(await sessions.bindPurchase(id, "p2", true, "pokemon_25")).toMatchObject({
      status: 503,
      code: "PURCHASE_UNREAD",
    });
  });
});
