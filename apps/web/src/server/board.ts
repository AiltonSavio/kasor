import { NETWORK, type Network } from "@/lib/config";
import { board, type GameEvidence, updateEvidence, weekOf } from "@/lib/games/board";
import { openRecordFile } from "./recordFile";
import { matchesSchema, networkGuard, stamp } from "./recordStamp";

// Keep the original pulls together. Verification and reversal apply to the entire game.
const games = `
CREATE TABLE board_games (
 evidence TEXT NOT NULL CHECK(json_valid(evidence)),
 network TEXT GENERATED ALWAYS AS (json_extract(evidence,'$.network')) STORED NOT NULL,
 kind TEXT GENERATED ALWAYS AS (json_extract(evidence,'$.kind')) STORED NOT NULL,
 game_id TEXT GENERATED ALWAYS AS (json_extract(evidence,'$.id')) STORED NOT NULL,
 handover_ms INTEGER GENERATED ALWAYS AS (json_extract(evidence,'$.handoverMs')) STORED,
 UNIQUE(network,kind,game_id)
);
CREATE INDEX board_week ON board_games(handover_ms);
`;
// Each paid Pack has one order at the Vault, so an order counts once. A Card sold back and pulled again is a new Pull.
const pulls = `
CREATE TABLE board_pulls (
 network TEXT NOT NULL,
 kind TEXT NOT NULL,
 game_id TEXT NOT NULL,
 pull_index INTEGER NOT NULL CHECK(pull_index IN (0,1)),
 order_ref TEXT,
 PRIMARY KEY(network,kind,game_id,pull_index),
 UNIQUE(network,order_ref),
 FOREIGN KEY(network,kind,game_id) REFERENCES board_games(network,kind,game_id)
);
`;
/** Schema 1 also kept each Card unique. */
const pullsV1 = pulls
  .replace(" order_ref TEXT,\n", " order_ref TEXT,\n card TEXT,\n")
  .replace(" UNIQUE(network,order_ref),\n", " UNIQUE(network,order_ref),\n UNIQUE(network,card),\n");

/** How many pulls a game of each kind the record takes can hold. */
const PULLS: Partial<Record<GameEvidence["kind"], number>> = { mystery: 2, battle: 2, split: 1 };
function cents(value: number | null) {
  return value === null || (Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000);
}
function valid(game: GameEvidence, network: Network) {
  const most = game && Object.hasOwn(PULLS, game.kind) && PULLS[game.kind];
  if (
    !most ||
    network !== "devnet" ||
    game.network !== network ||
    game.fixture !== false ||
    typeof game.id !== "string" ||
    !game.id.trim() ||
    typeof game.invalidated !== "boolean" ||
    typeof game.unwound !== "boolean" ||
    (game.handoverMs !== null && !Number.isSafeInteger(game.handoverMs)) ||
    !Array.isArray(game.pulls) ||
    game.pulls.length > most ||
    (game.undecided !== undefined && (game.undecided !== true || game.kind !== "battle"))
  )
    return false;
  for (let i = 0; i < game.pulls.length; i++) {
    const p = game.pulls[i];
    if (
      !Object.hasOwn(game.pulls, i) ||
      !p ||
      typeof p !== "object" ||
      Array.isArray(p) ||
      p.index !== i ||
      (game.kind === "battle" && p.seat !== i) ||
      (p.seat !== undefined &&
        ((p.seat !== 0 && p.seat !== 1) || (i > 0 && p.seat === game.pulls[0].seat))) ||
      typeof p.symbol !== "string" ||
      typeof p.order !== "string" ||
      typeof p.card !== "string" ||
      (p.mint !== null && typeof p.mint !== "string") ||
      !["verified", "pending", "compensated", "failed"].includes(p.state) ||
      !cents(p.insuredCents) ||
      !cents(p.checkedCents)
    )
      return false;
  }
  return true;
}

export function openBoard({ file, network, now }: { file: string; network: Network; now: () => number }) {
  const { db, prepare, tx } = openRecordFile({
    file,
    network,
    name: "board",
    exclusive: true,
    pragmas: "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;",
    migrations: [
      (db) => {
        db.exec(games + pulls);
        stamp(db, network);
      },
      (db) => {
        db.exec(`ALTER TABLE board_pulls RENAME TO board_pulls_v1;
${pulls}
INSERT INTO board_pulls SELECT network,kind,game_id,pull_index,order_ref FROM board_pulls_v1;
DROP TABLE board_pulls_v1;`);
      },
    ],
    validate(db, version) {
      if (!matchesSchema(db, games + (version === 1 ? pullsV1 : pulls)))
        throw new Error(`The board file does not match schema ${version}`);
    },
    otherNetwork: networkGuard("board", "board_games", 1),
  });
  function decode(raw: unknown): GameEvidence | undefined {
    try {
      const game = JSON.parse(String(raw));
      return valid(game, network) ? game : undefined;
    } catch {
      return undefined;
    }
  }
  function find(id: string, kind: GameEvidence["kind"]): GameEvidence | undefined {
    const row = prepare("SELECT evidence FROM board_games WHERE network=? AND kind=? AND game_id=?").get(
      network,
      kind,
      id,
    );
    return row && decode(row.evidence);
  }
  /** A room's game, whichever of the two games it was. */
  const room = (id: string) => find(id, "mystery") ?? find(id, "battle");
  function record(game: GameEvidence) {
    if (!valid(game, network)) throw new Error("Invalid board evidence");
    tx(() => {
      const previous = find(game.id, game.kind);
      const next = updateEvidence(previous, game);
      if (!next) throw new Error("Conflicting original pull");
      if (previous === next) return;
      prepare(`INSERT INTO board_games(evidence) VALUES (?)
 ON CONFLICT(network,kind,game_id) DO UPDATE SET evidence=excluded.evidence`).run(JSON.stringify(next));
      for (const p of next.pulls) {
        prepare(`INSERT INTO board_pulls(network,kind,game_id,pull_index,order_ref)
 VALUES (?,?,?,?,?)
 ON CONFLICT(network,kind,game_id,pull_index) DO UPDATE SET
 order_ref=coalesce(board_pulls.order_ref,excluded.order_ref)`).run(
          network,
          next.kind,
          next.id,
          p.index,
          p.order || null,
        );
      }
    });
  }
  function read(at: number, current: number) {
    const { start, end } = weekOf(at);
    const rows = prepare(`SELECT evidence FROM board_games WHERE (handover_ms>=? AND handover_ms<?)
 OR (handover_ms IS NULL AND ?)`).all(start, end, Number(current >= start && current < end));
    return board(
      rows.map((row) => decode(row.evidence)).filter((game) => game !== undefined),
      network,
      at,
    );
  }
  return {
    record,
    evidence: find,
    room,
    week(at?: number) {
      const current = now();
      return read(at ?? current, current).week;
    },
    delta(id: string, kind: GameEvidence["kind"] = "mystery") {
      const game = find(id, kind);
      if (!game) return;
      const current = now();
      return read(game.handoverMs ?? current, current).delta(id, kind);
    },
    close: () => {
      if (slot[key]?.record === record) delete slot[key];
      db.close();
    },
  };
}

const key = Symbol.for("kasor.board");
const slot = globalThis as unknown as { [key]?: ReturnType<typeof openBoard> };
export function boardStore() {
  const file = process.env.BOARD_DB_FILE;
  if (
    !file ||
    NETWORK !== "devnet" ||
    process.env.KASOR_HOST === "cloudflare" ||
    process.env.KASOR_MODE === "held"
  )
    return;
  slot[key] ??= openBoard({ file, network: NETWORK, now: Date.now });
  return slot[key];
}
