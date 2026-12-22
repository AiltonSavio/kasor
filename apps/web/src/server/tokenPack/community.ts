import { randomBytes } from "node:crypto";
import { isAddress } from "@solana/kit";
import type { Network } from "@/lib/config";
import type { ClaimedPage } from "@/lib/tokenPack/claimed";
import type { Draft, Published, Unpayable } from "@/lib/tokenPack/community";
import type { AccessRefusal } from "@/lib/tokenPack/control";
import { type CheckoutDeps, pageCheckout } from "../checkout/session";
import type { BoundPurchase } from "../checkout/store";
import { createLimiter } from "../limiter";
import { publicActions } from "../packSplit/pages";
import { openRecordFile } from "../recordFile";
import { matchesSchema, networkGuard, stamp } from "../recordStamp";
import type { Rpc } from "../tokenVerdicts";
import { visitorAddress } from "../visitor";
import { walletProof } from "../walletProof";
import { socialArt, validateDraft } from "./design";
import { type Delegation, type Refusal, squadsDelegation, tokenAccess } from "./ownership";
import { type Delivery, report } from "./report";

type Deps = Pick<CheckoutDeps, "store" | "now"> & {
  file: string;
  rpc?: Rpc;
  /** The site's addresses; the first is named when a request comes from none of them. */
  origins: string[];
  network: Network;
  lending?: boolean;
  blocked?: () => string[];
  delivered: Delivery;
  /** An owner's whole share by the operator's record (ADR 0018), in USDC base units: what payouts are made from. */
  earnedBy: (owner: string) => Promise<bigint>;
  /** Since when a published page's token cannot pay for its cheapest Pack; undefined while it can, or unchecked. */
  unpayable?: (mint: string) => Unpayable | undefined;
};
type Page = { id: string; owner: string; mint: string; revision: number; draft: string; live: string | null };
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const denied = () => reply({ error: "Sign a fresh request with the wallet that owns this token." }, 403);
const changed = () => reply({ error: "This design changed. Open it again before editing." }, 409);
const invalid = () => reply({ error: "Check the mint, Packs, colour and HTTPS links." }, 400);
/** "Lately", for the claimed tokens' list: the Packs of the last seven days. */
const RECENT_MS = 7 * 86_400_000;
const CLAIMED_KEPT_MS = 30_000;
const random = () => randomBytes(16).toString("hex");
const refusalOf = ({ reason, words, vault }: Refusal) => ({ reason, words, ...(vault && { vault }) });

const PAGE_SCHEMA = ` CREATE TABLE pages(id TEXT PRIMARY KEY,network TEXT NOT NULL,owner TEXT NOT NULL,mint TEXT NOT NULL,revision INTEGER NOT NULL,draft TEXT NOT NULL,live TEXT);
 CREATE TABLE visits(page TEXT,day TEXT,source TEXT,n INTEGER NOT NULL,PRIMARY KEY(page,day,source));
 CREATE INDEX by_owner ON pages(network,owner);`;
// The wallet a Squads v4 vault named for a mint's page (docs/adr/0021): only the newest memo per (mint, vault) is kept.
const DELEGATION_SCHEMA = ` CREATE TABLE delegations(network TEXT NOT NULL,mint TEXT NOT NULL,vault TEXT NOT NULL,multisig TEXT NOT NULL,vault_index INTEGER NOT NULL,delegate TEXT NOT NULL,slot INTEGER NOT NULL,signature TEXT NOT NULL,PRIMARY KEY(network,mint,vault));`;

export function openCommunity(deps: Deps) {
  const { now, network } = deps;
  const proof = walletProof(deps);
  const checkout = pageCheckout(deps);
  const { db, prepare } = openRecordFile({
    file: deps.file,
    network,
    name: "creator page",
    pragmas: "PRAGMA busy_timeout = 5000; PRAGMA max_page_count = 131072;",
    migrations: [
      (db, network) => {
        db.exec(PAGE_SCHEMA + DELEGATION_SCHEMA);
        stamp(db, network);
      },
      (db) => db.exec(DELEGATION_SCHEMA),
    ],
    adopt: stamp,
    validate(db, version) {
      if (!matchesSchema(db, version < 2 ? PAGE_SCHEMA : PAGE_SCHEMA + DELEGATION_SCHEMA))
        throw new Error("The creator page file has an unknown schema");
    },
    otherNetwork: networkGuard("creator page", "pages", 1),
  });

  const delegations = (mint: string): Delegation[] =>
    prepare(
      "SELECT mint,vault,multisig,vault_index AS 'index',delegate,slot FROM delegations WHERE network=? AND mint=?",
    ).all(network, mint) as Delegation[];
  /** Keeps the newest delegation per (mint, vault); an older one, or another wallet in the same slot, is refused. */
  function storeDelegation(d: Delegation, signature: string): Omit<AccessRefusal, "vault"> | undefined {
    const held = db
      .prepare("SELECT delegate,slot FROM delegations WHERE network=? AND mint=? AND vault=?")
      .get(network, d.mint, d.vault) as { delegate: string; slot: number } | undefined;
    if (held && held.slot > d.slot && held.delegate !== d.delegate)
      return { reason: "older-memo", words: "A newer memo from this multisig names another wallet." };
    if (held && held.slot === d.slot && held.delegate !== d.delegate)
      return {
        reason: "same-slot",
        words: "Another memo in the same slot names another wallet: ask the multisig for a fresh one.",
      };
    if (held && held.slot >= d.slot) return;
    db.prepare("INSERT OR REPLACE INTO delegations VALUES(?,?,?,?,?,?,?,?)").run(
      network,
      d.mint,
      d.vault,
      d.multisig,
      d.index,
      d.delegate,
      d.slot,
      signature,
    );
  }
  const access = (wallet: string, mint: string, entry = false) =>
    tokenAccess(network, deps.rpc, wallet, mint, { entry, delegations });
  const find = (id: string) =>
    prepare("SELECT * FROM pages WHERE id=? AND network=?").get(id, network) as Page | undefined;
  const disabled = (page: Pick<Page, "id" | "owner" | "mint">) =>
    deps.blocked?.().some((x) => x === page.id || x === page.owner || x === page.mint);
  function livePage(row: Page | undefined): Published | undefined {
    if (!row?.live) return;
    const { canonical, id: pageId, revision, draft } = JSON.parse(row.live);
    if (canonical === true) return { id: pageId, revision, draft };
  }
  function published(id: string) {
    const row = find(id);
    return row && !disabled(row) ? livePage(row) : undefined;
  }
  // Independent publications remain historical records until explicitly republished.
  function current(mint: string, includeDisabled = false) {
    const rows = prepare(
      "SELECT id FROM pages WHERE network=? AND mint=? AND live IS NOT NULL AND json_extract(live,'$.canonical')=1",
    ).all(network, mint);
    for (const row of rows) {
      const page = includeDisabled ? livePage(find(String(row.id))) : published(String(row.id));
      if (page) return page;
    }
  }
  const totals = (row: Page) =>
    report(
      checkout.pagePurchases(row.id, 0),
      row.owner,
      0,
      Number.MAX_SAFE_INTEGER,
      deps.delivered,
      (source) =>
        Number(
          prepare("SELECT sum(n) AS count FROM visits WHERE page=? AND source=?").get(row.id, source)
            ?.count ?? 0,
        ),
    )[0];
  /** True when `id` has a canonical, non-disabled live page — without loading its inline image blobs. */
  const isPublished = (id: string): boolean => {
    const row = prepare(
      "SELECT owner, mint, json_extract(live,'$.canonical') AS canonical FROM pages WHERE id=? AND network=? AND live IS NOT NULL",
    ).get(id, network) as { owner: string; mint: string; canonical: number | null } | undefined;
    return !!row && row.canonical === 1 && !disabled({ id, owner: row.owner, mint: row.mint });
  };
  /** When the page went live: an edit republished keeps it. A page published before it was kept has none. */
  const claimedAtFrom = (publishedAt: unknown): number | undefined =>
    typeof publishedAt === "number" ? publishedAt : undefined;
  const claimedAt = (row: Page): number | undefined =>
    row.live ? claimedAtFrom(JSON.parse(row.live).publishedAt) : undefined;
  /** Delivered Packs, volume and Packs this week of `reserved`: public figures, so never the Owner share. */
  const figures = (reserved: BoundPurchase[]) => {
    const since = (start: number) =>
      report(reserved, undefined, start, Number.MAX_SAFE_INTEGER, deps.delivered, () => 0)[0];
    const all = since(0);
    const recent = since(now() - RECENT_MS);
    return { packs: all.packs, recentPacks: recent.packs, volume: all.volume };
  };
  /** The Packs a community's card is chosen from: its Pokémon Packs whenever it offers one, else all of its Packs. */
  const standsFor = (codes: string[]) => {
    const pokemon = codes.filter((code) => code.includes("pokemon"));
    return pokemon.length > 0 ? pokemon : codes;
  };
  /**
   * Every token with a live page, with its page's figures, in the order the pages were made; then every
   * other token a Pack was delivered for, with its Packs and volume and no owner.
   */
  const claimed = () => {
    const rows = (
      db
        .prepare(
          "SELECT id, owner, mint, json_extract(live,'$.publishedAt') AS published_at, json_extract(live,'$.draft.packs') AS packs FROM pages WHERE network=? AND live IS NOT NULL AND json_extract(live,'$.canonical')=1 ORDER BY rowid",
        )
        .all(network) as { id: string; owner: string; mint: string; published_at: unknown; packs: string }[]
    ).filter((row) => !disabled(row));
    const tokens: ClaimedPage[] = rows.map((row) => {
      const at = claimedAtFrom(row.published_at);
      return {
        mint: row.mint,
        claimed: true,
        ...(at === undefined ? {} : { claimedAt: at }),
        offers: standsFor(JSON.parse(row.packs)),
        ...figures(checkout.pagePurchases(row.id, 0)),
      };
    });
    const listed = new Set(tokens.map((t) => t.mint));
    const unpaged = Map.groupBy(
      deps.store.unpagedTokenPurchases(0).filter((p) => !listed.has(p.session.depositToken as string)),
      (p) => p.session.depositToken as string,
    );
    for (const [mint, reserved] of unpaged) {
      const unclaimed = figures(reserved);
      if (unclaimed.packs > 0) tokens.push({ mint, claimed: false, ...unclaimed });
    }
    return tokens;
  };
  // Anyone may ask: the list is read from the record at most once per `CLAIMED_KEPT_MS`, however often it is asked.
  let kept: { at: number; tokens: ClaimedPage[] } | undefined;
  const claimedKept = () => {
    if (!kept || now() - kept.at >= CLAIMED_KEPT_MS) kept = { at: now(), tokens: claimed() };
    return kept.tokens;
  };
  const rowsFor = (owner: string) =>
    db
      .prepare("SELECT * FROM pages WHERE network=? AND owner=? ORDER BY rowid DESC")
      .all(network, owner) as Page[];
  const limits = createLimiter({ max: 40, windowMs: 60000, now });
  async function handle(req: Request) {
    const url = new URL(req.url);
    if (req.method === "GET") {
      if (url.searchParams.has("claimed")) {
        if (url.searchParams.get("claimed") !== "1" || url.searchParams.size !== 1) return invalid();
        return reply({ tokens: claimedKept() });
      }
      const publisher = url.searchParams.get("publishedBy");
      if (publisher !== null) {
        if (!isAddress(publisher) || url.searchParams.size !== 1) return invalid();
        if (!limits.hit(visitorAddress(req)).ok) return reply({ error: "Try again in a minute." }, 429);
        const pages = rowsFor(publisher).flatMap((row) => {
          const page = livePage(row);
          if (!page || disabled(row)) return [];
          if (page.draft.actions) page.draft.actions = publicActions(network, page.draft);
          const { visits, buyers, packs, volume, earned } = totals(row);
          const unpayable = deps.unpayable?.(page.draft.mint);
          return [
            {
              id: page.id,
              mint: page.draft.mint,
              title: page.draft.title,
              live: true,
              published: page,
              stats: { visits, buyers, packs, volume, earned },
              ...(unpayable && { unpayable }),
            },
          ];
        });
        const paid = deps.store.paidTo(publisher);
        const earned = await deps.earnedBy(publisher);
        return reply({ pages, paid: String(paid), owed: String(earned > paid ? earned - paid : 0n) });
      }
      const viewer = url.searchParams.get("wallet");
      if (viewer !== null) {
        const mint = url.searchParams.get("mint");
        if (!mint || !isAddress(mint) || !isAddress(viewer)) return invalid();
        if (!limits.hit(visitorAddress(req)).ok) return reply({ error: "Try again in a minute." }, 429);
        try {
          const result = disabled({ id: "", owner: viewer, mint }) ? undefined : await access(viewer, mint);
          const page = result?.allowed ? current(mint) : undefined;
          return reply({
            verified: !!result?.allowed,
            ...(result && !result.allowed && { refusal: refusalOf(result) }),
            design: page ? { ...page, live: true, revision: find(page.id)?.revision } : undefined,
          });
        } catch {
          return reply({ error: "Couldn't check access" }, 503);
        }
      }
      const alias = url.searchParams.get("resolve");
      if (alias !== null) {
        if (url.searchParams.size !== 1 || !/^[a-f0-9]{32}$/.test(alias)) return invalid();
        const row = db
          .prepare(
            "SELECT owner, mint, live IS NOT NULL AS has_live, json_extract(draft,'$.linked') AS linked FROM pages WHERE id=? AND network=?",
          )
          .get(alias, network) as
          | { owner: string; mint: string; has_live: number; linked: number | null }
          | undefined;
        // Before resets retained the alias, only a visit or reservation can distinguish a retired page from a private draft.
        return row &&
          !disabled({ id: alias, owner: row.owner, mint: row.mint }) &&
          (row.has_live === 1 ||
            row.linked === 1 ||
            db.prepare("SELECT 1 FROM visits WHERE page=? LIMIT 1").get(alias) ||
            checkout.pagePurchases(alias, 0).length)
          ? reply({ mint: row.mint })
          : reply({ error: "Unknown community link." }, 404);
      }
      const mint = url.searchParams.get("mint");
      if (
        mint !== null &&
        (!isAddress(mint) || url.searchParams.has("id") || url.searchParams.getAll("mint").length !== 1)
      )
        return invalid();
      const page = mint ? current(mint) : published(url.searchParams.get("id") ?? "");
      if (!page)
        return mint && !url.searchParams.has("social")
          ? reply(null)
          : reply({ error: "This design is unpublished or disabled." }, 404);
      if (page.draft.actions) page.draft.actions = publicActions(network, page.draft);
      if (url.searchParams.get("social") === "1") {
        const art = await socialArt(page.draft);
        if (published(page.id)?.revision !== page.revision) return changed();
        return reply({ ...page, socialArt: art });
      }
      return reply(page);
    }
    if (!limits.hit(visitorAddress(req)).ok) return reply({ error: "Try again in a minute." }, 429);
    if (req.method !== "POST") return invalid();
    try {
      const reader = req.body?.getReader();
      if (!reader) return invalid();
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > 1800000) {
          await reader.cancel();
          return invalid();
        }
        parts.push(value);
      }
      const body = JSON.parse(Buffer.concat(parts).toString());
      if (typeof body.visit === "string" && (body.source === "button" || body.source === "page")) {
        if (!isPublished(body.visit)) return invalid();
        db.prepare("INSERT INTO visits VALUES(?,?,?,1) ON CONFLICT(page,day,source) DO UPDATE SET n=n+1").run(
          body.visit,
          new Date(now()).toISOString().slice(0, 10),
          body.source,
        );
        return reply({ ok: true });
      }
      const { payload, wallet, message, signature } = body;
      if (typeof payload !== "string" || typeof wallet !== "string" || !isAddress(wallet)) return invalid();
      const input = JSON.parse(payload);
      const { action, id, revision } = input;
      if (
        !["verify", "read", "list", "save", "publish", "unpublish", "report", "recover"].includes(action) ||
        (id !== undefined && (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)))
      )
        return invalid();
      const existingMint = id && action !== "recover" ? find(id)?.mint : undefined;
      const manages = ["verify", "save", "publish", "unpublish"].includes(action);
      if (action === "verify" && id !== undefined) return invalid();
      const mint =
        existingMint ?? (action === "verify" ? input.mint : manages ? input.draft?.mint : undefined);
      if (manages && (typeof mint !== "string" || !isAddress(mint))) return invalid();

      const request = { wallet, payload, action, id, mint, site: req.headers.get("origin") };
      if (message === undefined) return reply({ message: proof.challenge(request) });
      if (action === "recover") {
        const result = await checkout.recover(proof, request, message, signature);
        if (result.outcome === "refused") return result.status === 403 ? denied() : changed();
        return reply({ secret: result.secret });
      }
      const verified = await proof.verify(request, message, signature);
      if (!verified) return denied();
      const documentFor = (row: Page) => {
        const { linked, ...draft } = JSON.parse(row.draft);
        return { id: row.id, revision: row.revision, draft, live: !!published(row.id) };
      };
      const list = () =>
        rowsFor(wallet).map((row) => ({
          id: row.id,
          title: (JSON.parse(row.draft) as Draft).title,
          mint: row.mint,
          live: !disabled(row) && !!livePage(row),
          ...(input.includeDrafts === true &&
            !disabled(row) && {
              owned: documentFor(row),
              stats: totals(row),
            }),
        }));
      if (action === "list") return reply({ pages: list() });
      const refuse = (refusal?: ReturnType<typeof refusalOf>) =>
        reply(
          {
            error: refusal?.words ?? "This wallet doesn't own this token.",
            ...(action === "verify" && {
              verified: false,
              ...(refusal && { refusal }),
              ...(input.includeDrafts === true && { pages: list() }),
            }),
          },
          403,
        );
      const check = async () => {
        try {
          if (verified.expired() || disabled({ id: id ?? "", owner: wallet, mint })) return refuse();
          const result = await access(wallet, mint);
          if (!result.allowed) return refuse(refusalOf(result));
          if (verified.expired()) return refuse();
        } catch {
          return reply({ error: "Couldn't check access" }, 503);
        }
      };
      if (action === "verify") {
        if (input.squads !== undefined) {
          const { multisig, signature } = input.squads ?? {};
          if (typeof multisig !== "string" || typeof signature !== "string" || !deps.rpc) return invalid();
          try {
            const before = await access(wallet, mint);
            if (!before.allowed && !before.vault) return refuse(refusalOf(before));
            if (!before.allowed && before.vault) {
              const read = await squadsDelegation(deps.rpc, {
                mint,
                wallet,
                vault: before.vault,
                multisig,
                signature,
              });
              const refused = "reason" in read ? read : storeDelegation(read.delegation, signature);
              if (refused) return refuse({ ...refused, vault: before.vault });
            }
          } catch {
            return reply({ error: "Couldn't check access" }, 503);
          }
        }
        const error = await check();
        if (error) return error;
        const page = current(mint);
        const row = page && find(page.id);
        return reply({
          verified: true,
          ...(input.includeDrafts === true && { pages: list() }),
          design:
            row && page
              ? row.owner === wallet
                ? documentFor(row)
                : { ...page, revision: row.revision, live: true }
              : undefined,
        });
      }
      const old = id ? find(id) : undefined;
      if (id && (!old || disabled(old) || (old.owner !== wallet && (!manages || !published(old.id)))))
        return denied();
      const owned = (row: Page) =>
        reply({ ...documentFor(row), ...(input.includeDrafts === true && manages && { pages: list() }) });
      if (action === "read") return old ? owned(old) : denied();
      if (action === "report" && old) {
        const { from, to } = input;
        const date = (day: string) =>
          typeof day === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(day) &&
          new Date(day).toISOString().startsWith(day);
        if (!date(from) || !date(to) || from > to) return invalid();
        if (Date.parse(to) - Date.parse(from) >= 92 * 86400000)
          return reply({ error: "Choose up to 92 days per report." }, 400);
        const rows = report(
          checkout.pagePurchases(id, 0),
          old.owner,
          Date.parse(from),
          Date.parse(to) + 86400000,
          deps.delivered,
          (source) => {
            const row = db
              .prepare("SELECT sum(n) AS count FROM visits WHERE page=? AND source=? AND day BETWEEN ? AND ?")
              .get(id, source, from, to);
            return Number(row?.count ?? 0);
          },
        );
        return reply({ network, from, to, rows });
      }
      if (old && revision !== old.revision) {
        console.warn(
          JSON.stringify({
            level: "warn",
            msg: "page-change-stale",
            page: old.id,
            action,
            sent: revision,
            stored: old.revision,
          }),
        );
        return changed();
      }
      if (action === "unpublish" && old) {
        if (!old.live) return changed();
        const error = await check();
        if (error) return error;
        // A reset retires the design. Keep only the fact that this ID was shared.
        const edit = db
          .prepare(
            "UPDATE pages SET owner=?,live=NULL,draft=json_set(?,'$.linked',json('true')),revision=revision+1 WHERE id=? AND revision=?",
          )
          .run(
            wallet,
            old.owner === wallet ? old.draft : JSON.stringify(JSON.parse(old.live).draft),
            id,
            revision,
          );
        return edit.changes ? owned(find(id) as Page) : changed();
      }
      if (action !== "save" && action !== "publish") return invalid();
      const draft = await validateDraft(input.draft);
      if (draft && old) {
        const stored = JSON.parse(old.draft) as Draft;
        for (const field of ["logo", "background", "wrapper"] as const) {
          if (input.draft[field] === stored[field]) draft[field] = stored[field];
        }
      }
      if (!draft || (old && draft.mint !== old.mint)) return invalid();
      const pageId = id ?? random();
      if (disabled({ owner: wallet, mint: draft.mint, id: pageId })) return denied();
      const next = (old?.revision ?? 0) + 1;
      let live = old?.live ?? null;
      if (action === "publish" && !draft.packs.length)
        return reply({ error: "Choose a Pack to publish." }, 409);
      const error = await check();
      if (error) return error;
      if (action === "publish") {
        // One origin owns the file. Check after the last await, immediately before the synchronous write.
        const active = current(mint, true);
        if (active && active.id !== pageId)
          return reply({ error: "This token is already published. Open Your communities to edit it." }, 409);
        live = JSON.stringify({
          canonical: true,
          id: pageId,
          revision: next,
          draft,
          // A page already live keeps its claim date; one live before the date was kept stays without.
          publishedAt: old?.live ? claimedAt(old) : now(),
        });
      }

      if (old) {
        const saved = !live && JSON.parse(old.draft).linked ? { ...draft, linked: true } : draft;
        if (
          !db
            .prepare(
              "UPDATE pages SET owner=?,draft=?,revision=?,live=? WHERE id=? AND revision=? AND owner=?",
            )
            .run(wallet, JSON.stringify(saved), next, live, id, revision, old.owner).changes
        )
          return changed();
      } else {
        const count = db
          .prepare("SELECT count(*) AS n FROM pages WHERE network=? AND owner=?")
          .get(network, wallet);
        if (Number(count?.n) >= 16)
          return reply(
            { error: "This wallet has reached the limit of 16 designs. Edit an existing design." },
            429,
          );
        db.prepare("INSERT INTO pages VALUES(?,?,?,?,?,?,?)").run(
          pageId,
          network,
          wallet,
          draft.mint,
          next,
          JSON.stringify(draft),
          live,
        );
      }
      return owned(find(pageId) as Page);
    } catch {
      return invalid();
    }
  }
  /**
   * The wallet owed a share of the Pack Fee on a pack reserved from this page now: its owner, while the owner still
   * controls the token (the chain read at most a minute old). Nobody when it doesn't, or when the chain can't be read.
   */
  async function owedOwner(id: string) {
    const row = find(id);
    if (!row || !published(id)) return;
    try {
      if ((await access(row.owner, row.mint, true)).allowed) return row.owner;
    } catch (error) {
      console.warn(
        JSON.stringify({ level: "warn", msg: "page-owner-unchecked", page: id, error: String(error) }),
      );
    }
  }
  /** Every page Players see now: its token and its Packs. */
  const livePages = () =>
    (
      db
        .prepare("SELECT * FROM pages WHERE network=? AND live IS NOT NULL ORDER BY rowid")
        .all(network) as Page[]
    ).flatMap((row) => {
      const page = !disabled(row) && livePage(row);
      return page ? [{ id: page.id, mint: page.draft.mint, packs: page.draft.packs }] : [];
    });
  /** Every page of this network, for the operator: a page switched off is listed as it stands, not as live. */
  const pages = () =>
    (
      db
        .prepare(
          "SELECT id, owner, mint, json_extract(live,'$.canonical') AS canonical, json_extract(live,'$.draft.title') AS live_title, json_extract(draft,'$.title') AS draft_title FROM pages WHERE network=? ORDER BY rowid DESC",
        )
        .all(network) as {
        id: string;
        owner: string;
        mint: string;
        canonical: number | null;
        live_title: string | null;
        draft_title: string | null;
      }[]
    ).map((row) => {
      const live = row.canonical === 1;
      return {
        id: row.id,
        owner: row.owner,
        mint: row.mint,
        title: String((live ? row.live_title : row.draft_title) ?? ""),
        live,
      };
    });
  return {
    handle,
    published,
    current,
    owedOwner,
    recordedOwner(id: string | undefined, mint: string, buyer: string): string | null | undefined {
      const page = id ?? current(mint, true)?.id;
      if (page !== undefined) {
        const row = find(page);
        return row?.mint === mint ? row.owner : undefined;
      }
      const owners = new Set(
        db
          .prepare("SELECT DISTINCT owner FROM pages WHERE network=? AND mint=? AND live IS NULL")
          .all(network, mint)
          .map((row) => String(row.owner)),
      );
      for (const claim of delegations(mint)) owners.add(claim.delegate);
      // Several wallets can hold drafts. A buyer who is none of them is not the owner, whoever is.
      if (owners.has(buyer)) return buyer;
      if (owners.size > 1) return null;
      return owners.values().next().value ?? null;
    },
    pages,
    livePages,
    close: () => db.close(),
  };
}
