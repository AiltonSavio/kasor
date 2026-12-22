import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { chain } from "./helpers/chainOwnership";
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
  const { act, service } = fixture();
  const publish = { action: "publish", draft };
  const first = await (await act(publish)).json();
  const duplicate = await act(publish);
  expect(duplicate.status).toBe(409);
  expect((await duplicate.json()).error).toBe(
    "This token is already published. Open Your communities to edit it.",
  );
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
  expect((await act({ ...update, revision: 2, draft: { ...draft, packs: [] } })).status).toBe(409);
  expect(
    (await act({ ...update, revision: 2, draft: { ...draft, packs: ["pokemon_25", "eipokemon_2500"] } }))
      .status,
  ).toBe(200);
  await act({ action: "unpublish", id: first.id, revision: 3 });
  expect(service.published(first.id)).toBeUndefined();
  const none = await read();
  expect([none.status, await none.json()]).toEqual([200, null]);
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
    expect((await (await act({ action: "list", includeDrafts: true })).json()).pages[0].stats).toEqual(
      result.rows[0],
    );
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
it("shows the owner what the page earned: their share of each pack and each Card sold, not one owed to an earlier owner", async () => {
  const { service, act, store, now, delivered } = fixture();
  const { id } = await (await act({ action: "publish", draft })).json();
  expect(await service.owedOwner(id)).toBe(address(ben));
  for (const [purchase, owner] of [
    ["mine", address(ben)],
    ["theirs", address(ana)],
    ["unpaid", address(ben)],
    ["kept", address(ben)],
    ["held", address(ben)],
  ]) {
    const s = store.openPublic(
      {
        id: purchase,
        wallet: address(ana),
        destination: draft.mint,
        packs: draft.packs,
        secretHash: "hash",
        source: "page",
        page: { id, revision: 1 },
      },
      now,
    );
    store.bind(s, purchase, { packFeeBps: 200, owner }, now);
  }
  for (const purchase of ["mine", "theirs", "kept", "held"]) delivered.add(purchase);
  const session = (id: string) => {
    const s = store.get(id);
    if (!s) throw new Error("Session missing");
    return s;
  };
  for (const purchase of ["mine", "theirs", "unpaid"])
    store.end(session(purchase), "sold", now, { signature: `sale-${purchase}`, amount: 21000000n, slot: 5n });
  store.end(session("kept"), "kept", now);
  const { rows } = await (await act({ action: "report", id, from: "2026-12-12", to: "2026-12-12" })).json();
  // Ben is owed both parts for the Card sold, and the rip's part for the Card kept and the Card held.
  expect(rows.map((r: { earned: string }) => r.earned)).toEqual(["500000", "500000", "0"]);
  expect(rows[0]).toMatchObject({ packs: 4, volume: "100000000" });
  const open = await (
    await service.handle(new Request(`https://kasor.test/api/checkout/pages?publishedBy=${address(ben)}`))
  ).json();
  expect(open.pages[0].stats).toEqual({
    visits: 0,
    packs: 4,
    buyers: 1,
    volume: "100000000",
    earned: "500000",
  });
  expect((await act({ action: "report", id, from: "2026-12-12", to: "2026-12-12" }, ana)).status).toBe(403);
  await act({ action: "unpublish", id, revision: 1 });
  expect(await service.owedOwner(id)).toBeUndefined();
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
it("names the site the request came from when it is one of the site's addresses, and only then", async () => {
  const sites = ["https://kasor.test", "https://beta.kasor.test"];
  const { signed, post } = fixture(false, undefined, sites);
  const list = { action: "list", includeDrafts: true };
  for (const site of sites) {
    const request = await signed(list, ben, site);
    expect(request.message.split("\n")[1]).toBe(site);
    expect((await post(request, site)).status).toBe(200);
  }
  const elsewhere = await signed(list, ben, "https://kasor.evil");
  expect(elsewhere.message.split("\n")[1]).toBe("https://kasor.test");
  const fromBeta = await signed(list, ben, "https://beta.kasor.test");
  expect((await post(fromBeta, "https://kasor.test")).status).toBe(403);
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

it("allows all devnet signers and checks every mainnet change", async () => {
  const dev = fixture();
  expect((await dev.act({ action: "publish", draft }, ana)).status).toBe(200);
  let owner = address(ben);
  const { act, service } = fixture(
    false,
    chain(() => owner),
  );
  expect((await act({ action: "verify", mint: draft.mint }, ana)).status).toBe(403);
  const { id } = await (await act({ action: "publish", draft })).json();
  owner = address(ana);
  for (const action of ["save", "publish", "unpublish"])
    expect((await act({ action, id, revision: 1, draft })).status).toBe(403);
  expect(service.current(draft.mint)?.id).toBe(id);
  expect((await act({ action: "publish", id, revision: 1, draft }, ana)).status).toBe(200);
  owner = address(ben);
  const moved = fixture(
    false,
    chain(() => owner),
  );
  const pending = await moved.signed({ action: "publish", draft });
  owner = address(ana);
  expect((await moved.post(pending)).status).toBe(403);
});
it("binds the mint and origin and consumes even concurrent challenges once", async () => {
  const { signed, post } = fixture();
  const request = await signed({ action: "verify", mint: draft.mint });
  expect(request.message.split("\n").slice(1, 6)).toEqual([
    "https://kasor.test",
    "devnet",
    address(ben),
    "verify",
    "new",
  ]);
  expect(request.message.split("\n")).toContain(draft.mint);
  expect((await Promise.all([post(request), post(request)])).map((r) => r.status).sort()).toEqual([200, 403]);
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
  const none = await read(`mint=${draft.mint}`);
  expect([none.status, await none.json()]).toEqual([200, null]);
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

it("legacy choices stay stored through reset", async () => {
  const { act, service } = fixture();
  const actions = { split: true, borrow: false, ripAgain: true };
  expect(
    (await act({ action: "publish", draft: { ...draft, actions: { ...actions, split: "true" } } })).status,
  ).toBe(400);
  const { id, revision } = await (await act({ action: "publish", draft: { ...draft, actions } })).json();
  expect(service.current(draft.mint)?.draft.actions).toEqual(actions);
  const reset = await (await act({ action: "unpublish", id, revision })).json();
  expect(reset.draft.actions).toEqual(actions);
  expect(service.current(draft.mint)).toBeUndefined();
});

it("keeps dormant financing choices private while lending is disabled", async () => {
  const { act, service } = fixture();
  const actions = { split: true, borrow: true, ripAgain: true };
  const { id } = await (await act({ action: "publish", draft: { ...draft, actions } })).json();
  const page = await service.handle(new Request(`https://kasor.test/api/checkout/pages?mint=${draft.mint}`));
  expect((await page.json()).draft.actions).toEqual({ split: false, borrow: false, ripAgain: false });
  expect((await (await act({ action: "read", id })).json()).draft.actions).toEqual(actions);
});

it("ignores every stored combination with and without platform lending", async () => {
  for (const lending of [true, false])
    for (const split of [true, false])
      for (const borrow of [true, false])
        for (const ripAgain of [true, false]) {
          const { act, service } = fixture(lending);
          const actions = { split, borrow, ripAgain };
          const published = await act({ action: "publish", draft: { ...draft, actions } });
          expect(published.status).toBe(200);
          const page = await service.handle(
            new Request(`https://kasor.test/api/checkout/pages?mint=${draft.mint}`),
          );
          expect((await page.json()).draft.actions).toEqual({
            split: false,
            borrow: false,
            ripAgain: false,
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

it("preserves saved legacy art and settings through publication and a colour edit", async () => {
  const { studioDraft } = await import("@/lib/tokenPack/community");
  const sharp = (await import("sharp")).default;
  const bytes = await sharp(Buffer.from(Array.from({ length: 3072 }, (_, i) => i % 251)), {
    raw: { width: 32, height: 32, channels: 3 },
  })
    .webp()
    .toBuffer();
  const art = `data:image/webp;base64,${bytes.toString("base64")}`;
  const { act } = fixture();
  const saved = await (
    await act({
      action: "save",
      draft: { ...draft, finish: "Poster", layout: "Gallery", wrapper: art, logo: art, background: art },
    })
  ).json();
  expect(saved.draft.logo).toBeTruthy();
  const design = studioDraft(saved.draft);
  expect(design).toEqual(saved.draft);
  const live = await (
    await act({ action: "publish", id: saved.id, revision: saved.revision, draft: design })
  ).json();
  expect(live.draft).toEqual(saved.draft);
  const edit = studioDraft({ ...live.draft, title: "New", color: "#112233", ground: "#aaaaaa" }, live.draft);
  expect(edit).toEqual({ ...saved.draft, color: "#112233" });
  expect(
    (await (await act({ action: "save", id: live.id, revision: live.revision, draft: edit })).json()).draft,
  ).toEqual(edit);
});

it("allows a new page without title or intro and resolves its current revision for another devnet signer", async () => {
  const { act } = fixture();
  const result = await act({ action: "publish", draft: { ...draft, title: "", intro: "" } });
  expect(result.status).toBe(200);
  const page = await result.json();
  expect(await (await act({ action: "verify", mint: draft.mint }, ana)).json()).toMatchObject({
    verified: true,
    design: page,
  });
});
it("lets a devnet signer design the SOL mint shown in its entry", async () => {
  const { act } = fixture();
  expect(
    (
      await act({
        action: "publish",
        draft: { ...draft, mint: "So11111111111111111111111111111111111111112" },
      })
    ).status,
  ).toBe(200);
});
it("rechecks access without another signature and never exposes a staged change", async () => {
  let owner = address(ben);
  const { service, act } = fixture(
    false,
    chain(() => owner),
  );
  const live = await (await act({ action: "publish", draft })).json();
  await act({ action: "save", id: live.id, revision: 1, draft: { ...draft, color: "#aabb77" } });
  const get = async () =>
    (
      await service.handle(
        new Request(`https://kasor.test/api/checkout/pages?wallet=${address(ana)}&mint=${draft.mint}`),
      )
    ).json();
  expect(await get()).toMatchObject({ verified: false, refusal: { reason: "not-controller" } });
  owner = address(ana);
  expect(await get()).toMatchObject({
    verified: true,
    design: { revision: 2, draft: { color: draft.color } },
  });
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

it("lists only live snapshots and the five public totals by wallet without signing", async () => {
  const { service, act, post } = fixture();
  const { id, revision } = await (await act({ action: "publish", draft })).json();
  await post({ visit: id, source: "page" });
  const edit = await (
    await act({ action: "save", id, revision, draft: { ...draft, title: "Secret edit" } })
  ).json();
  await act({ action: "save", draft: { ...draft, title: "Private draft" } });
  const read = (owner: string) =>
    service.handle(new Request(`https://kasor.test/api/checkout/pages?publishedBy=${owner}`));
  expect((await read("bad")).status).toBe(400);
  expect(await (await read(address(ana))).json()).toEqual({ pages: [], paid: "0", owed: "0" });
  const result = await (await read(address(ben))).json();
  expect(result.pages).toHaveLength(1);
  expect(result.pages[0]).toMatchObject({
    id,
    mint: draft.mint,
    live: true,
    published: { id, revision, draft: { title: draft.title } },
  });
  expect(result.pages[0].stats).toEqual({ visits: 1, packs: 0, buyers: 0, volume: "0", earned: "0" });
  expect(JSON.stringify(result)).not.toMatch(/Secret edit|Private draft|owned/);
  await act({ action: "unpublish", id, revision: edit.revision });
  expect(await (await read(address(ben))).json()).toEqual({ pages: [], paid: "0", owed: "0" });
});

it("tells the owner, in their published list, since when their token cannot pay for its cheapest Pack", async () => {
  // Ben's Frogs page sells the $25 and $50 Packs. Since 19:07 no swap route sells $25 of Frogs for USDC.
  const { service, act, unpayable, blocked } = fixture();
  const { id } = await (
    await act({ action: "publish", draft: { ...draft, packs: ["pokemon_50", "pokemon_25"] } })
  ).json();
  await act({ action: "save", draft: { ...draft, mint: address(ben), title: "Draft only" } });
  expect(service.livePages()).toEqual([{ id, mint: draft.mint, packs: ["pokemon_50", "pokemon_25"] }]);
  const read = async () =>
    (
      await (
        await service.handle(new Request(`https://kasor.test/api/checkout/pages?publishedBy=${address(ben)}`))
      ).json()
    ).pages[0];
  expect((await read()).unpayable).toBeUndefined();
  const since = Date.UTC(2026, 11, 18, 19, 7);
  unpayable.set(draft.mint, { since, price: 25, reason: "No swap route to USDC now." });
  expect((await read()).unpayable).toEqual({ since, price: 25, reason: "No swap route to USDC now." });
  blocked.add(id);
  expect(service.livePages()).toEqual([]);
});

it("tells an owner what Kasor still owes them: their share by the operator's record, less what Kasor has paid", async () => {
  // Ben earned $0.125 on each of three rips from his page and was paid for one.
  const { service, store, earned } = fixture();
  earned.set(address(ben), 375_000n);
  store.recordPayout("PayoutSig", [{ payee: address(ben), amount: 125_000n }], 1n, 1);
  const read = async (owner: string) =>
    (await service.handle(new Request(`https://kasor.test/api/checkout/pages?publishedBy=${owner}`))).json();
  expect(await read(address(ben))).toEqual({ pages: [], paid: "125000", owed: "250000" });
  expect(await read(address(ana))).toEqual({ pages: [], paid: "0", owed: "0" });
});

it("lists every published token with its Packs, its Packs this week, volume and when it was claimed, never the owner's share", async () => {
  // Ben claims Frogs on December 12 and a second token an hour later. Ana rips a $25 Pack from Frogs that day and one
  // nine days later; the second token sells nothing.
  const { service, act, store, now, delivered, reserved, advance, blocked } = fixture();
  const frogs = await (await act({ action: "publish", draft })).json();
  advance();
  const quiet = await (await act({ action: "publish", draft: { ...draft, mint: address(ben) } })).json();
  const DAY = 86_400_000;
  for (const [purchase, at] of [
    ["first", now],
    ["later", now + 9 * DAY],
  ] as const) {
    const s = store.openPublic(
      {
        id: purchase,
        wallet: address(ana),
        destination: draft.mint,
        packs: draft.packs,
        secretHash: "hash",
        source: "page",
        page: { id: frogs.id, revision: frogs.revision },
      },
      at,
    );
    store.bind(s, purchase, { packFeeBps: 200, owner: address(ben) }, at);
    reserved.set(purchase, at);
    delivered.add(purchase);
  }
  advance(10 * DAY);
  // An edit republished later keeps the day the token was claimed.
  await act({
    action: "publish",
    id: frogs.id,
    revision: frogs.revision,
    draft: { ...draft, title: "Frogs 2" },
  });
  const list = async () =>
    (await service.handle(new Request("https://kasor.test/api/checkout/pages?claimed=1"))).json();
  const { tokens } = await list();
  expect(tokens).toEqual([
    {
      mint: draft.mint,
      claimed: true,
      claimedAt: now,
      offers: draft.packs,
      packs: 2,
      recentPacks: 1,
      volume: "50000000",
    },
    {
      mint: address(ben),
      claimed: true,
      claimedAt: now + 3_600_000,
      offers: draft.packs,
      packs: 0,
      recentPacks: 0,
      volume: "0",
    },
  ]);
  // The same figures Ben reads for his own pages.
  const own = await (
    await service.handle(new Request(`https://kasor.test/api/checkout/pages?publishedBy=${address(ben)}`))
  ).json();
  for (const token of tokens) {
    const { stats } = own.pages.find((p: { mint: string }) => p.mint === token.mint);
    expect(token).not.toHaveProperty("earned");
    expect({ packs: token.packs, volume: token.volume }).toEqual({
      packs: stats.packs,
      volume: stats.volume,
    });
  }
  await act({ action: "unpublish", id: quiet.id, revision: quiet.revision });
  blocked.add(frogs.id);
  advance(30_000);
  expect(await list()).toEqual({ tokens: [] });
  expect(
    (await service.handle(new Request("https://kasor.test/api/checkout/pages?claimed=1&mint=x"))).status,
  ).toBe(400);
});

it("answers the claimed tokens from a copy kept half a minute, however often it is asked", async () => {
  const { service, act, advance } = fixture();
  await act({ action: "publish", draft });
  const list = async () =>
    (await (await service.handle(new Request("https://kasor.test/api/checkout/pages?claimed=1"))).json())
      .tokens.length;
  expect(await list()).toBe(1);
  await act({ action: "publish", draft: { ...draft, mint: address(ben) } });
  expect(await list()).toBe(1);
  advance(30_000);
  expect(await list()).toBe(2);
});

it("gives a page live before Kasor kept the claim time no claim date, even when it is republished", async () => {
  const { service, act, advance, file } = fixture();
  const page = await (await act({ action: "publish", draft })).json();
  new DatabaseSync(file).exec("UPDATE pages SET live=json_remove(live,'$.publishedAt')");
  advance();
  await act({
    action: "publish",
    id: page.id,
    revision: page.revision,
    draft: { ...draft, title: "Frogs 2" },
  });
  const { tokens } = await (
    await service.handle(new Request("https://kasor.test/api/checkout/pages?claimed=1"))
  ).json();
  expect(tokens[0]).not.toHaveProperty("claimedAt");
});

it("lists a token ripped from its unclaimed page by its own Packs and volume, with no owner, and drops it once claimed", async () => {
  // Ana rips two $25 Packs for Ben's token before anyone claims its page, one of them nine days ago.
  const { service, act, store, now, delivered, reserved, advance } = fixture();
  const DAY = 86_400_000;
  advance(10 * DAY);
  for (const [purchase, at] of [
    ["old", now],
    ["new", now + 9 * DAY],
    ["usdc", now + 9 * DAY],
  ] as const) {
    const s = store.openPublic(
      {
        id: purchase,
        wallet: address(ana),
        destination: purchase === "usdc" ? null : address(ben),
        packs: draft.packs,
        secretHash: "hash",
        source: "direct",
      },
      at,
    );
    store.bind(s, purchase, null, at);
    reserved.set(purchase, at);
    delivered.add(purchase);
  }
  const list = async () =>
    (await (await service.handle(new Request("https://kasor.test/api/checkout/pages?claimed=1"))).json())
      .tokens;
  expect(await list()).toEqual([
    { mint: address(ben), claimed: false, packs: 2, recentPacks: 1, volume: "50000000" },
  ]);
  await act({ action: "publish", draft: { ...draft, mint: address(ben) } });
  advance(30_000);
  expect(await list()).toEqual([expect.objectContaining({ mint: address(ben), claimed: true, packs: 0 })]);
});

it("reads the recorded owner for an address checkout, including an unpublished page", async () => {
  const { act, service } = fixture();
  const owner = () => service.recordedOwner(undefined, draft.mint, address(ana));
  expect(owner()).toBeNull();
  const page = await (await act({ action: "publish", draft })).json();
  expect(owner()).toBe(address(ben));
  expect((await act({ action: "unpublish", id: page.id, revision: page.revision })).ok).toBe(true);
  expect(owner()).toBe(address(ben));
  await act({ action: "save", draft }, ana);
  expect(owner()).toBe(address(ana));
  await act({ action: "publish", draft });
  expect(owner()).toBe(address(ben));
  expect(service.recordedOwner(undefined, address(ben), address(ana))).toBeNull();
});

it("publishes only the selected Split action while the runner is active and the mint is listed", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const { act, service } = fixture(true);
  const actions = { split: true, borrow: true, ripAgain: true };
  const { id } = await (await act({ action: "publish", draft: { ...draft, actions } })).json();
  const check = async (split: boolean) => {
    for (const query of [`mint=${draft.mint}`, `id=${id}`]) {
      const response = await service.handle(new Request(`data:,?${query}`));
      expect((await response.json()).draft.actions).toEqual({ split, borrow: false, ripAgain: false });
    }
    const list = await service.handle(new Request(`data:,?publishedBy=${address(ben)}`));
    expect((await list.json()).pages[0].published.draft.actions).toEqual({
      split,
      borrow: false,
      ripAgain: false,
    });
  };
  vi.stubEnv("PACK_SPLIT_PAGES", draft.mint);
  await check(false);
  vi.stubGlobal(Symbol.for("kasor.packSplitRunner"), { timers: [] });
  await check(false);
  vi.stubGlobal(Symbol.for("kasor.packSplitRunner"), { timers: [1] });
  for (const list of [undefined, "", address(ben)]) {
    vi.stubEnv("PACK_SPLIT_PAGES", list);
    await check(false);
  }
  vi.stubEnv("PACK_SPLIT_PAGES", `${address(ben)}, ${draft.mint} `);
  await check(true);
  await act({
    action: "publish",
    id,
    revision: 1,
    draft: { ...draft, actions: { ...actions, split: false } },
  });
  await check(false);
});
