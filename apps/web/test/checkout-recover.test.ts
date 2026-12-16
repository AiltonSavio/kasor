import { sign } from "node:crypto";
import { address } from "@solana/kit";
import { expect, it } from "vitest";
import { createCheckoutRoutes } from "@/server/checkout/routes";
import { createCheckoutSessions, sha256 } from "@/server/checkout/session";
import { walletProof } from "@/server/walletProof";
import { delivered, FROG, ok, perps, publicWorld, purchase, reserveFor } from "./helpers/checkout";
import { ana, fixture, address as walletOf } from "./helpers/tokenCreator";

it("rotates only a public session secret and consumes the proof even for a refused move", async () => {
  const deps = publicWorld().depsOf();
  const sessions = createCheckoutSessions(deps);
  const proof = walletProof({ ...deps, origins: ["https://kasor.test"] });
  const wallet = address(walletOf(ana));
  const opened = ok(await sessions.openPublic({ wallet, destination: FROG }));
  const app = ok(await sessions.openApp(perps, { returnUrl: perps.returnUrls[0] }));
  function attempt(id: string) {
    const action = "recover";
    const request = { wallet, id, action, payload: JSON.stringify({ action, id }) };
    const message = proof.challenge(request);
    const signature = sign(null, Buffer.from(message), ana.privateKey).toString("base64");
    return {
      recover: () => sessions.recover(proof, request, message, signature),
      verify: () => proof.verify(request, message, signature),
    };
  }
  const { recover } = attempt(opened.session.id);
  const { secret } = ok(await recover());
  expect(secret).not.toBe(opened.secret);
  expect(await recover()).toMatchObject({ outcome: "refused", status: 403 });
  expect(deps.store.get(opened.session.id)).toMatchObject({ secretHash: sha256(secret) });
  const refused = attempt(app.session.id);
  expect(await refused.recover()).toMatchObject({ outcome: "refused", status: 403 });
  expect(await refused.verify()).toBeUndefined();
});

it("refuses Keep with the original secret and accepts it with the recovered secret", async () => {
  const creator = fixture();
  const { w, depsOf } = publicWorld();
  const deps = { ...depsOf(), store: creator.store };
  const sessions = createCheckoutSessions(deps);
  const routes = createCheckoutRoutes(deps);
  const wallet = walletOf(ana);
  const opened = ok(await sessions.openPublic({ wallet, destination: FROG }));
  const id = opened.session.id;
  const reserve = reserveFor(
    () => sessions,
    () => w,
  );
  expect(await reserve(id, "pokemon_25", "p1", { wallet })).toBeUndefined();
  w.purchases.set(
    "p1",
    purchase({ wallet, payment: "paid", hold: "used", signature: "Pay1", card: delivered }),
  );
  const recovered = await creator.act({ action: "recover", id }, ana);
  expect(recovered.status).toBe(200);
  const { secret } = await recovered.json();
  const keep = (secret: string) =>
    routes.handle(
      new Request(`https://kasor.test/api/checkout/sessions/${id}/keep`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret }),
      }),
    );
  const denied = await keep(opened.secret);
  expect(denied.status).toBe(401);
  expect(await denied.json()).toMatchObject({ code: "WRONG_SECRET" });
  const kept = await keep(secret);
  expect(kept.status).toBe(200);
  expect(await kept.json()).toMatchObject({ session: { state: "kept" } });
});
