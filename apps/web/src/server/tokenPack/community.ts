import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { getPublicKeyFromAddress, isAddress, type SignatureBytes, verifySignature } from "@solana/kit";
import type { Network } from "@/lib/config";
import type { Draft, Published } from "@/lib/tokenPack/community";
import { actionsOff } from "@/lib/tokenPack/community";
import type { CheckoutStore } from "../checkout/store";
import { createLimiter } from "../limiter";
import type { Rpc } from "../tokenVerdicts";
import { visitorAddress } from "../visitor";
import { socialArt, validateDraft } from "./design";
import { ownsToken } from "./ownership";
import { type Delivery, report } from "./report";

type Deps = {
  file: string;
  rpc?: Rpc;
  origin: string;
  network: Network;
  lending?: boolean;
  now: () => number;
  blocked?: () => string[];
  store: CheckoutStore;
  delivered: Delivery;
};
type Page = { id: string; owner: string; mint: string; revision: number; draft: string; live: string | null };
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const denied = () => reply({ error: "Sign a fresh request with the wallet that owns this token." }, 403);
const changed = () => reply({ error: "This design changed. Open it again before editing." }, 409);
const invalid = () => reply({ error: "Check the mint, Packs, colour and HTTPS links." }, 400);
const random = () => randomBytes(16).toString("hex");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function openCommunity(deps: Deps) {
  const { now, network } = deps;
  const db = new DatabaseSync(deps.file);
  db.exec(`PRAGMA busy_timeout = 5000;
 PRAGMA max_page_count = 131072;
 CREATE TABLE IF NOT EXISTS pages(id TEXT PRIMARY KEY,network TEXT NOT NULL,owner TEXT NOT NULL,mint TEXT NOT NULL,revision INTEGER NOT NULL,draft TEXT NOT NULL,live TEXT);
 CREATE TABLE IF NOT EXISTS visits(page TEXT,day TEXT,source TEXT,n INTEGER NOT NULL,PRIMARY KEY(page,day,source));
 CREATE INDEX IF NOT EXISTS by_owner ON pages(network,owner);`);
  const find = (id: string) =>
    db.prepare("SELECT * FROM pages WHERE id=? AND network=?").get(id, network) as Page | undefined;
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
    const rows = db
      .prepare(
        "SELECT id FROM pages WHERE network=? AND mint=? AND live IS NOT NULL AND json_extract(live,'$.canonical')=1",
      )
      .all(network, mint);
    for (const row of rows) {
      const page = includeDisabled ? livePage(find(String(row.id))) : published(String(row.id));
      if (page) return page;
    }
  }
  const totals = (row: Page) =>
    report(deps.store, row.id, row.owner, 0, Number.MAX_SAFE_INTEGER, deps.delivered, (source) =>
      Number(
        db.prepare("SELECT sum(n) AS count FROM visits WHERE page=? AND source=?").get(row.id, source)
          ?.count ?? 0,
      ),
    )[0];
  const rowsFor = (owner: string) =>
    db
      .prepare("SELECT * FROM pages WHERE network=? AND owner=? ORDER BY rowid DESC")
      .all(network, owner) as Page[];
  const limits = createLimiter({ max: 40, windowMs: 60000, now });
  const challenges = new Map<string, { expires: number }>();
  async function handle(req: Request) {
    const url = new URL(req.url);
    if (req.method === "GET") {
      const publisher = url.searchParams.get("publishedBy");
      if (publisher !== null) {
        if (!isAddress(publisher) || url.searchParams.size !== 1) return invalid();
        if (!limits.hit(visitorAddress(req)).ok) return reply({ error: "Try again in a minute." }, 429);
        const pages = rowsFor(publisher).flatMap((row) => {
          const page = livePage(row);
          if (!page || disabled(row)) return [];
          if (page.draft.actions) page.draft.actions = actionsOff;
          const { visits, buyers, packs, volume, earned } = totals(row);
          return [
            {
              id: page.id,
              mint: page.draft.mint,
              title: page.draft.title,
              live: true,
              published: page,
              stats: { visits, buyers, packs, volume, earned },
            },
          ];
        });
        return reply({ pages, paid: String(deps.store.paidTo(publisher)) });
      }
      const viewer = url.searchParams.get("wallet");
      if (viewer !== null) {
        const mint = url.searchParams.get("mint");
        if (!mint || !isAddress(mint) || !isAddress(viewer)) return invalid();
        if (!limits.hit(visitorAddress(req)).ok) return reply({ error: "Try again in a minute." }, 429);
        try {
          const verified =
            !disabled({ id: "", owner: viewer, mint }) && (await ownsToken(network, deps.rpc, viewer, mint));
          const page = verified ? current(mint) : undefined;
          return reply({
            verified,
            design: page ? { ...page, live: true, revision: find(page.id)?.revision } : undefined,
          });
        } catch {
          return reply({ error: "Couldn't check access" }, 503);
        }
      }
      const alias = url.searchParams.get("resolve");
      if (alias !== null) {
        if (url.searchParams.size !== 1 || !/^[a-f0-9]{32}$/.test(alias)) return invalid();
        const row = find(alias);
        // Before resets retained the alias, only a visit or reservation can distinguish a retired page from a private draft.
        return row &&
          !disabled(row) &&
          (row.live ||
            JSON.parse(row.draft).linked === true ||
            db.prepare("SELECT 1 FROM visits WHERE page=? LIMIT 1").get(alias) ||
            deps.store.pagePurchases(alias, 0).length)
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
      if (!page) return reply({ error: "This design is unpublished or disabled." }, 404);
      if (page.draft.actions) page.draft.actions = actionsOff;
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
        if (!published(body.visit)) return invalid();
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

      const prefix = [
        "Kasor Token Pack v2",
        deps.origin,
        network,
        wallet,
        action,
        id ?? "new",
        hash(payload),
        mint ?? "-",
        "",
      ].join("\n");
      if (message === undefined) {
        for (const [m, { expires }] of challenges) if (expires <= now()) challenges.delete(m);
        const expiry = now() + 120000;
        const challenge = `${prefix + new Date(expiry).toISOString()}\n${random()}`;
        challenges.set(challenge, { expires: expiry });
        return reply({ message: challenge });
      }
      const { expires } = challenges.get(message) ?? {};
      if (!expires || expires <= now() || !message.startsWith(prefix) || typeof signature !== "string")
        return denied();
      const key = await getPublicKeyFromAddress(wallet);
      if (
        !(await verifySignature(
          key,
          Buffer.from(signature, "base64") as unknown as SignatureBytes,
          Buffer.from(message),
        )) ||
        expires <= now() ||
        !challenges.delete(message)
      )
        return denied();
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
      if (action === "recover") {
        const session = id && deps.store.get(id);
        if (session?.kind !== "public" || session.wallet !== wallet) return denied();
        const secret = random() + random();
        return deps.store.rotateSecret(session, hash(secret), now()) ? reply({ secret }) : changed();
      }
      const check = async () => {
        try {
          if (
            expires <= now() ||
            disabled({ id: id ?? "", owner: wallet, mint }) ||
            !(await ownsToken(network, deps.rpc, wallet, mint)) ||
            expires <= now()
          )
            return reply(
              {
                error: "This wallet doesn't own this token.",
                ...(action === "verify" && {
                  verified: false,
                  ...(input.includeDrafts === true && { pages: list() }),
                }),
              },
              403,
            );
        } catch {
          return reply({ error: "Couldn't check access" }, 503);
        }
      };
      if (action === "verify") {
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
          deps.store,
          id,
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
      if (old && revision !== old.revision) return changed();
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
          return reply({ error: "This token is already published. Open Your tokens to edit it." }, 409);
        live = JSON.stringify({
          canonical: true,
          id: pageId,
          revision: next,
          draft,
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
  /** The wallet a published page belongs to: the one owed a share of the Pack Fee on packs reserved from it. */
  const ownerOf = (id: string) => {
    const row = find(id);
    return row && published(id) ? row.owner : undefined;
  };
  /** Every page of this network, for the operator: a page switched off is listed as it stands, not as live. */
  const pages = () =>
    (db.prepare("SELECT * FROM pages WHERE network=? ORDER BY rowid DESC").all(network) as Page[]).map(
      (row) => {
        const draft = (livePage(row)?.draft ?? JSON.parse(row.draft)) as Draft;
        return { id: row.id, owner: row.owner, mint: row.mint, title: draft.title, live: !!livePage(row) };
      },
    );
  return { handle, published, current, ownerOf, pages };
}
