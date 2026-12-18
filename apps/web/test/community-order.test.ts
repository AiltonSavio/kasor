import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { type Front, serve } from "../worker/entry";
import { draft, fixture } from "./helpers/tokenCreator";

const old = { ...draft, layout: "Default", packs: ["onepiece_50", "pokemon_25"] };
const arranged = { ...old, arranged: true };
const endpoint = "https://kasor.test/api/checkout/pages";

it.each([old, arranged])(
  "passes signed draft %# through the Worker and preserves its order marker",
  async (design) => {
    const { service, signed } = fixture();
    const front: Front = {
      network: "devnet",
      country: "BR",
      visitor: "203.0.113.7",
      origin: (req) => service.handle(req),
      app: async (_, publication) => {
        if (!publication) throw Error("Missing publication");
        return publication.response;
      },
      mark: (r) => r,
    };
    const request = await signed({ action: "publish", draft: design });
    expect(request.message.split("\n")[6]).toBe(createHash("sha256").update(request.payload).digest("hex"));
    const saved = await serve(
      new Request(endpoint, { method: "POST", body: JSON.stringify(request) }),
      front,
    );
    expect(saved.status).toBe(200);
    expect((await saved.json()).draft).toEqual(design);
    for (const url of [`${endpoint}?mint=${draft.mint}`, `https://kasor.test/tokens/${draft.mint}`]) {
      const page = await serve(new Request(url), front);
      expect((await page.json()).draft).toEqual(design);
    }
  },
);

it("binds both the marker and Pack order to the publish signature", async () => {
  const { signed, post } = fixture();
  const request = await signed({ action: "publish", draft: arranged });
  for (const changed of [old, { ...arranged, packs: [...old.packs].reverse() }]) {
    expect(
      (await post({ ...request, payload: JSON.stringify({ action: "publish", draft: changed }) })).status,
    ).toBe(403);
  }
  expect((await post(request)).status).toBe(200);
});

it("reads unknown fields from stored JSON and omits them only on a validated rewrite", async () => {
  const { file, service, act } = fixture();
  const { id, revision } = await (await act({ action: "publish", draft: old })).json();
  const future = { ...old, futureOrder: true };
  const db = new DatabaseSync(file);
  try {
    db.prepare("UPDATE pages SET draft=?,live=json_set(live,'$.draft',json(?)) WHERE id=?").run(
      JSON.stringify(future),
      JSON.stringify(future),
      id,
    );
  } finally {
    db.close();
  }
  expect(service.published(id)?.draft).toEqual(future);
  expect((await (await act({ action: "read", id })).json()).draft).toEqual(future);
  expect((await act({ action: "publish", id, revision, draft: future })).status).toBe(200);
  expect(service.published(id)?.draft).toEqual(old);
});

it("rejects a nonliteral order marker", async () => {
  const { act } = fixture();
  expect((await act({ action: "publish", draft: { ...old, arranged: "true" } })).status).toBe(400);
});
