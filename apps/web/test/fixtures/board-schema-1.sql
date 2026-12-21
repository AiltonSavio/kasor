CREATE TABLE board_games (
 evidence TEXT NOT NULL CHECK(json_valid(evidence)),
 network TEXT GENERATED ALWAYS AS (json_extract(evidence,'$.network')) STORED NOT NULL,
 kind TEXT GENERATED ALWAYS AS (json_extract(evidence,'$.kind')) STORED NOT NULL,
 game_id TEXT GENERATED ALWAYS AS (json_extract(evidence,'$.id')) STORED NOT NULL,
 handover_ms INTEGER GENERATED ALWAYS AS (json_extract(evidence,'$.handoverMs')) STORED,
 UNIQUE(network,kind,game_id)
);
CREATE INDEX board_week ON board_games(handover_ms);
CREATE TABLE board_pulls (
 network TEXT NOT NULL,
 kind TEXT NOT NULL,
 game_id TEXT NOT NULL,
 pull_index INTEGER NOT NULL CHECK(pull_index IN (0,1)),
 order_ref TEXT,
 card TEXT,
 PRIMARY KEY(network,kind,game_id,pull_index),
 UNIQUE(network,order_ref),
 UNIQUE(network,card),
 FOREIGN KEY(network,kind,game_id) REFERENCES board_games(network,kind,game_id)
);
PRAGMA application_id = 1262572356;
PRAGMA user_version = 1;
