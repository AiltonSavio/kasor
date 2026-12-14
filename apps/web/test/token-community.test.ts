import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { address, ana, ben, draft, fixture } from "./helpers/tokenCreator";

it("keeps drafts private, checks the exact signed action once, and expires old challenges", async () => {
  const { post, signed, act, advance, service } = fixture();
  const request = await signed({ action: "save", draft });
  const saved = await (await post(request)).json();
  expect(saved.draft).toEqual(draft);
  expect(service.published(saved.id)).toBeUndefined();
  expect((await post(request)).status).toBe(403);
  expect((await act({ action: "read", id: saved.id }, ana)).status).toBe(403);
  expect((await (await act({ action: "read", id: saved.id })).json()).draft).toEqual(draft);
  const forged = await signed({ action: "save", draft });
  expect((await post({ ...forged, payload: JSON.stringify({ action: "publish", draft }) })).status).toBe(403);
  advance();
  expect((await post(forged)).status).toBe(403);
});
it("publishes one canonical page, pins the mint, preserves the live revision until republished and stops stale edits", async () => {
  const { act, service, stop } = fixture();
  const publish = { action: "publish", draft };
  const first = await (await act(publish)).json();
  expect((await act(publish)).status).toBe(409);
  const read = () => service.handle(new Request(`https://kasor.test/api/checkout/pages?mint=${draft.mint}`));
  expect(await (await read()).json()).toEqual({ id: first.id, revision: 1, draft });
  const update = { ...publish, id: first.id, revision: 1 };
  expect((await act({ ...update, draft: { ...draft, mint: address(ben) } })).status).toBe(400);
  expect(
    (await act({ ...update, draft: { ...draft, logo: "data:image/webp;base64,PHN2Zz4=" } })).status,
  ).toBe(400);
  expect((await act({ ...update, draft: { ...draft, social: "javascript:foo" } })).status).toBe(400);
  await act({ ...update, action: "save", draft: { ...draft, title: "New" } });
  expect(service.published(first.id)?.draft.title).toBe("Frogs");
  expect((await act(update)).status).toBe(409);
  stop();
  expect((await act({ ...update, revision: 2 })).status).toBe(409);
  await act({ action: "unpublish", id: first.id, revision: 2 });
  expect(service.published(first.id)).toBeUndefined();
  expect((await read()).status).toBe(404);
});
it("counts each delivered Purchase by its reservation date and its verified conversion only once after unpublish", async () => {
  const { act, store, now, delivered } = fixture();
  const { id } = await (await act({ action: "publish", draft })).json();
  for (const purchase of ["paid", "refunded", "unfinished"]) {
    const s = store.openPublic(
      {
        id: purchase,
        wallet: address(ana),
        destination: draft.mint,
        packs: draft.packs,
        secretHash: "hash",
        source: "button",
        page: { id, revision: 1 },
      },
      now,
    );
    store.bind(s, purchase, null, now);
  }
  delivered.add("paid");
  const paid = store.get("paid");
  if (!paid) throw new Error("Purchase missing");
  store.end(paid, "sold", now, { signature: "sale", amount: 42000000n, slot: 3n });
  const sold = store.get("paid");
  if (!sold) throw new Error("Sale missing");
  store.swapped(sold, { signature: "swap", amount: 41850000000n, mint: draft.mint, decimals: 6 }, now);
  await act({ action: "unpublish", id, revision: 1 });
  const query = { action: "report", id, from: "2026-12-12", to: "2026-12-12" };
  for (let i = 0; i < 2; i++) {
    const result = await (await act(query)).json();
    expect(result.rows[0]).toMatchObject({
      source: "all",
      buyers: 1,
      packs: 1,
      volume: "25000000",
      sales: "42000000",
      converted: 1,
      spent: "42000000",
      units: "41850000000",
      decimals: 6,
    });
    expect(result.rows[1].packs).toBe(0);
    expect(result.rows[2].packs).toBe(1);
    expect(JSON.stringify(result)).not.toContain(address(ana));
  }
  expect((await act(query, ana)).status).toBe(403);
  expect((await (await act({ ...query, from: "2026-12-11", to: "2026-12-11" })).json()).rows[0].packs).toBe(
    0,
  );
});
it("only the buying wallet can resume a public session on another device", async () => {
  const { act, store, now } = fixture();
  const id = "d".repeat(32);
  store.openPublic(
    {
      id,
      wallet: address(ana),
      destination: draft.mint,
      packs: draft.packs,
      secretHash: "original",
      source: "direct",
    },
    now,
  );
  expect((await act({ action: "recover", id }, ben)).status).toBe(403);
  const first = await (await act({ action: "recover", id }, ana)).json();
  const second = await (await act({ action: "recover", id }, ana)).json();
  expect(first.secret).toMatch(/^[0-9a-f]{64}$/);
  expect(second.secret).not.toEqual(first.secret);
});
it("reports link and button visits separately, and counts a Keep and a sale without a swap", async () => {
  const { act, post, store, now, delivered } = fixture();
  const { id } = await (await act({ action: "publish", draft })).json();
  for (const source of ["button", "page"] as const) {
    await post({ visit: id, source });
    const session = store.openPublic(
      {
        id: source,
        wallet: address(ana),
        destination: draft.mint,
        packs: draft.packs,
        secretHash: "hash",
        source,
        page: { id, revision: 1 },
      },
      now,
    );
    store.bind(session, source, null, now);
    delivered.add(source);
    const paid = store.get(source);
    if (!paid) throw new Error("Expected the original session");
    if (source === "page") store.end(paid, "kept", now);
    else store.end(paid, "sold", now, { signature: "sale", amount: 42000000n, slot: 4n });
  }
  const { rows } = await (await act({ action: "report", id, from: "2026-12-12", to: "2026-12-12" })).json();
  expect(rows[0]).toMatchObject({
    visits: 2,
    buyers: 1,
    packs: 2,
    volume: "50000000",
    keeps: 1,
    sales: "42000000",
    converted: 0,
    spent: "0",
    units: "0",
  });
  expect(rows[1]).toMatchObject({ visits: 1, packs: 1, keeps: 1, sales: "0" });
  expect(rows[2]).toMatchObject({ visits: 1, packs: 1, keeps: 0, sales: "42000000" });
});

it("does not charge server-rendered public reads against a creator's request limit", async () => {
  const { service, act } = fixture();
  const { id } = await (await act({ action: "publish", draft })).json();
  for (let i = 0; i < 41; i++) {
    const read = await service.handle(new Request(`https://kasor.test/api/checkout/pages?id=${id}`));
    expect(read.status).toBe(200);
  }
  expect((await act({ action: "read", id })).status).toBe(200);
});

it("uses the configured signing origin even on a forwarded request", async () => {
  const { service } = fixture();
  const response = await service.handle(
    new Request("https://forwarder.test/api/checkout/pages", {
      method: "POST",
      body: JSON.stringify({ wallet: address(ben), payload: JSON.stringify({ action: "list" }) }),
    }),
  );
  expect((await response.json()).message.split("\n")[1]).toBe("https://kasor.test");
});
it("limits new drafts by owner without preventing edits, and bounds a report", async () => {
  const { act } = fixture();
  const first = await (await act({ action: "save", draft })).json();
  for (let i = 1; i < 16; i++) expect((await act({ action: "save", draft })).status).toBe(200);
  expect((await act({ action: "save", draft })).status).toBe(429);
  expect((await act({ action: "publish", id: first.id, revision: 1, draft })).status).toBe(200);
  expect((await act({ action: "report", id: first.id, from: "2020-01-01", to: "2026-12-12" })).status).toBe(
    400,
  );
});

it("credits the UTC reservation day even when binding occurs after midnight", async () => {
  const { store, now, act, delivered, reserved } = fixture();
  const { id } = await (await act({ action: "publish", draft })).json();
  const session = store.openPublic(
    {
      id: "late",
      wallet: address(ana),
      destination: draft.mint,
      packs: draft.packs,
      secretHash: "hash",
      source: "page",
      page: { id, revision: 1 },
    },
    now - 2000,
  );
  store.bind(session, "late", null, now + 1000);
  delivered.add("late");
  reserved.set("late", now - 1000);
  for (const day of ["2026-12-11", "2026-12-12"]) {
    const { rows } = await (await act({ action: "report", id, from: day, to: day })).json();
    expect(rows[0].packs).toBe(day === "2026-12-11" ? 1 : 0);
  }
});

it("requires independent approval for the exact mint even with a valid signature", async () => {
  const { act } = fixture();
  expect((await act({ action: "publish", draft }, ana)).status).toBe(403);
  expect((await act({ action: "save", draft: { ...draft, mint: address(ben) } })).status).toBe(403);
  expect((await act({ action: "verify", mint: draft.mint })).status).toBe(200);
});

it("suspends live revisions, refuses conflicting reviews and never transfers private results", async () => {
  const { act, review, grant, service, post, signed } = fixture();
  const { id } = await (await act({ action: "publish", draft })).json();
  const stale = await signed({ action: "unpublish", id, revision: 1 });
  const beforeTransfer = await signed({ action: "unpublish", id, revision: 1 });
  const next = { ...grant, wallet: address(ana), decision: crypto.randomUUID() };
  review(grant, next);
  expect(service.published(id)).toBeUndefined();
  for (const who of [ana, ben])
    expect((await act({ action: "verify", mint: draft.mint }, who)).status).toBe(403);
  review(next);
  expect((await post(stale)).status).toBe(403);
  for (const action of ["save", "publish", "unpublish"]) {
    for (const who of [ana, ben])
      expect((await act({ action, id, revision: 1, draft }, who)).status).toBe(403);
  }
  const query = { action: "report", id, from: "2026-12-12", to: "2026-12-12" };
  expect((await act(query, ana)).status).toBe(403);
  expect((await act(query)).status).toBe(200);
  expect((await act({ action: "verify", mint: draft.mint }, ana)).status).toBe(200);
  review({ ...grant, decision: crypto.randomUUID() });
  expect((await post(beforeTransfer)).status).toBe(403);
  expect(service.published(id)).toBeUndefined();
});

it("checks authority again after waiting for Pack availability", async () => {
  const { review, act } = fixture(() => review());
  expect((await act({ action: "publish", draft })).status).toBe(403);
});

it("rejects stale, suspended, wrong-site and wrong-network evidence and two simultaneous claimants", async () => {
  const { review, grant, act, post, signed } = fixture();
  for (const change of [
    { status: "suspended" },
    { network: "mainnet" },
    { origin: "https://elsewhere.test" },
    { issued: grant.issued + 1 },
    { expires: grant.issued },
    { expires: grant.issued + 86400001 },
    { decision: "-".repeat(36) },
  ]) {
    review({ ...grant, ...change });
    expect((await act({ action: "verify", mint: draft.mint })).status).toBe(403);
  }
  review(grant);
  const claim = { action: "verify", mint: draft.mint };
  const request = await signed(claim);
  expect(request.message.split("\n").slice(1, 6)).toEqual([
    grant.origin,
    "devnet",
    grant.wallet,
    "verify",
    "new",
  ]);
  expect(request.message.split("\n")).toContain(draft.mint);
  const results = await Promise.all([post(request), post(request), act(claim, ana)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 403, 403]);
  const stale = await signed(claim);
  review({ ...grant, issued: grant.issued - 1 });
  expect((await post(stale)).status).toBe(403);
});

it("resolves two independent links without importing a design, purchase or report into the mint", async () => {
  const { file, act, service, store, now, delivered } = fixture();
  const ids = ["a".repeat(32), "b".repeat(32)];
  const db = new DatabaseSync(file);
  for (const id of ids)
    db.prepare("INSERT INTO pages VALUES(?,?,?,?,?,?,?)").run(
      id,
      "devnet",
      address(ana),
      draft.mint,
      7,
      JSON.stringify(draft),
      JSON.stringify({ id, revision: 7, draft }),
    );
  db.close();
  const read = (query: string) =>
    service.handle(new Request(`https://kasor.test/api/checkout/pages?${query}`));
  expect((await read(`mint=${draft.mint}`)).status).toBe(404);
  for (const id of ids) {
    expect(service.published(id)).toBeUndefined();
    expect(await (await read(`resolve=${id}`)).json()).toEqual({ mint: draft.mint });
  }
  const session = store.openPublic(
    {
      id: "c".repeat(32),
      wallet: address(ana),
      destination: draft.mint,
      packs: draft.packs,
      secretHash: "hash",
      source: "button",
      page: { id: ids[0], revision: 7 },
    },
    now,
  );
  store.bind(session, "paid", null, now);
  delivered.add("paid");
  const { id } = await (
    await act({ action: "publish", draft: { ...draft, title: "New club", layout: "Gallery" } })
  ).json();
  const response = await read(`mint=${draft.mint}&social=1`);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    id,
    revision: 1,
    draft: { ...draft, title: "New club", layout: "Gallery" },
  });
  const query = { action: "report", from: "2026-12-12", to: "2026-12-12" };
  expect((await act({ ...query, id: ids[0] })).status).toBe(403);
  for (const page of [...ids, id]) {
    const result = await (await act({ ...query, id: page }, page === id ? ben : ana)).json();
    expect(result.rows[0].packs).toBe(page === ids[0] ? 1 : 0);
  }
  await act({ action: "unpublish", id, revision: 1 });
  expect(await (await read(`resolve=${id}`)).json()).toEqual({ mint: draft.mint });
  expect((await read(`mint=${draft.mint}&social=1`)).status).toBe(404);
  expect((await act({ action: "recover", id: session.id }, ana)).status).toBe(200);
});
it("accepts only presentation, real Pack codes and the destination as a token preference", async () => {
  const { act, service } = fixture();
  for (const patch of [
    { layout: "Other" },
    { prefer: address(ben) },
    { title: "Kasor Verified ✓" },
    { intro: "Official Kasor support" },
    { social: "https://ana:ben@example.com" },
  ]) {
    expect((await act({ action: "publish", draft: { ...draft, ...patch } })).status).toBe(400);
  }
  const { id } = await (
    await act({
      action: "publish",
      draft: {
        ...draft,
        price: 1,
        odds: 1,
        recipient: address(ben),
        signer: address(ana),
        disclosures: false,
      },
    })
  ).json();
  expect(service.published(id)?.draft).toEqual(draft);
});

it("does not resolve a private draft, even with its exact id, and keeps a reset alias after more edits", async () => {
  const { service, act } = fixture();
  const { id } = await (await act({ action: "save", draft })).json();
  const alias = () => service.handle(new Request(`https://kasor.test/api/checkout/pages?resolve=${id}`));
  expect((await alias()).status).toBe(404);
  await act({ action: "publish", id, draft, revision: 1 });
  await act({ action: "unpublish", id, revision: 2 });
  await act({ action: "save", id, revision: 3, draft: { ...draft, title: "Private" } });
  expect(await (await alias()).json()).toEqual({ mint: draft.mint });
});

it("keeps an approved selection across a failed refresh, then drops it on a confirmed reset", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  const { publicPageRead } = await import("@/lib/data/community");
  const client = new QueryClient();
  const read = publicPageRead(draft.mint);
  const live = { id: "a".repeat(32), revision: 2, draft };
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json(live);
    expect(await client.fetchQuery(read)).toEqual(live);
    globalThis.fetch = async () => new Response(null, { status: 503 });
    await expect(client.fetchQuery(read)).rejects.toThrow();
    expect(client.getQueryData(read.queryKey)).toEqual(live);
    globalThis.fetch = async () => new Response(null, { status: 404 });
    expect(await client.fetchQuery(read)).toBeNull();
  } finally {
    globalThis.fetch = original;
    client.clear();
  }
});

it("only explicit creator switches survive publication, and reset clears them", async () => {
  const { act, service } = fixture();
  const actions = { split: true, borrow: false, ripAgain: true };
  expect(
    (await act({ action: "publish", draft: { ...draft, actions: { ...actions, split: "true" } } })).status,
  ).toBe(400);
  const { id, revision } = await (await act({ action: "publish", draft: { ...draft, actions } })).json();
  expect(service.current(draft.mint)?.draft.actions).toEqual(actions);
  const reset = await (await act({ action: "unpublish", id, revision })).json();
  expect(reset.draft.actions).toBeUndefined();
  expect(service.current(draft.mint)).toBeUndefined();
});

it("keeps dormant financing choices private while lending is disabled", async () => {
  const { act, service } = fixture();
  const actions = { split: true, borrow: true, ripAgain: true };
  const { id } = await (await act({ action: "publish", draft: { ...draft, actions } })).json();
  const page = await service.handle(new Request(`https://kasor.test/api/checkout/pages?mint=${draft.mint}`));
  expect((await page.json()).draft.actions).toEqual({ split: true, borrow: false, ripAgain: false });
  expect((await (await act({ action: "read", id })).json()).draft.actions).toEqual(actions);
});

it("publishes every signed combination with and without platform lending", async () => {
  for (const lending of [true, false])
    for (const split of [true, false])
      for (const borrow of [true, false])
        for (const ripAgain of [true, false]) {
          const { act, service } = fixture(undefined, lending);
          const actions = { split, borrow, ripAgain };
          const published = await act({ action: "publish", draft: { ...draft, actions } });
          expect(published.status).toBe(200);
          const page = await service.handle(
            new Request(`https://kasor.test/api/checkout/pages?mint=${draft.mint}`),
          );
          expect((await page.json()).draft.actions).toEqual({
            split,
            borrow: lending && borrow,
            ripAgain: lending && borrow && ripAgain,
          });
        }
});

it("lists a wallet's pages newest first with the mint each names and whether it is live", async () => {
  const { act } = fixture();
  const saved = await (await act({ action: "save", draft: { ...draft, title: "Moonfrog" } })).json();
  const live = await (await act({ action: "publish", draft })).json();
  const { pages } = await (await act({ action: "list" })).json();
  expect(pages).toEqual([
    { id: live.id, title: "Frogs", mint: draft.mint, live: true },
    { id: saved.id, title: "Moonfrog", mint: draft.mint, live: false },
  ]);
  expect((await (await act({ action: "list" }, ana)).json()).pages).toEqual([]);
});

it("keeps saved artwork through editing and publishing, including the social preview", async () => {
  const { act, service } = fixture();
  const image = `data:image/webp;base64,${readFileSync("public/packs/small/token/mixed-25.webp", "base64")}`;
  const { id } = await (
    await act({ action: "save", draft: { ...draft, finish: "Poster", wrapper: image, background: image } })
  ).json();
  const saved = await (await act({ action: "read", id })).json();
  expect(saved.draft.finish).toBe("Poster");
  expect(saved.draft.wrapper).toMatch(/^data:image\/webp;base64,UklGR/);
  expect(saved.draft.background).toMatch(/^data:image\/webp;base64,UklGR/);
  const published = await act({
    action: "publish",
    id,
    revision: saved.revision,
    draft: { ...saved.draft, title: "Frog Club" },
  });
  expect(published.status).toBe(200);
  const live = service.published(id)?.draft;
  expect(live).toMatchObject({
    title: "Frog Club",
    finish: "Poster",
    wrapper: expect.stringMatching(/^data:image\/webp;base64,UklGR/),
    background: expect.stringMatching(/^data:image\/webp;base64,UklGR/),
  });
  const social = await service.handle(
    new Request(`https://kasor.test/api/checkout/pages?mint=${draft.mint}&social=1`),
  );
  expect((await social.json()).socialArt).toMatch(/^data:image\/png;base64,iVBOR/);
});
