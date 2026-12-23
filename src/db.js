"use strict";
/* Database adapter — one interface, two engines:
 *
 *   SQLite  (default) : zero-config file DB, built into Node 22+ (node:sqlite).
 *                        Handles thousands of users on a single server.
 *   Postgres (optional): set DATABASE_URL env var for hosted / multi-instance
 *                        deployments and heavy concurrent write load.
 *
 * Interface (works identically for both — await works on sync results too):
 *   db.prepare(sql) -> { get(...params), all(...params), run(...params) }
 *   db.exec(sql)    -> run schema / statements
 *   db.close()      -> shut down pool (pg only)
 *
 * run() resolves { lastInsertRowid, changes }.
 */

const path = require("path");

function schema(pk) {
  return `
CREATE TABLE IF NOT EXISTS users (
  id ${pk},
  name TEXT NOT NULL,
  handle TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  avatar_url TEXT DEFAULT '',
  banner_url TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  socials TEXT DEFAULT '[]',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS videos (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  file_url TEXT NOT NULL,
  thumb_url TEXT DEFAULT '',
  duration REAL DEFAULT 0,
  views INTEGER DEFAULT 0,
  visibility TEXT DEFAULT 'Public',
  made_for_kids INTEGER DEFAULT 0,
  location TEXT DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS shorts (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caption TEXT NOT NULL,
  description TEXT DEFAULT '',
  file_url TEXT NOT NULL,
  thumb_url TEXT DEFAULT '',
  duration REAL DEFAULT 0,
  views INTEGER DEFAULT 0,
  visibility TEXT DEFAULT 'Public',
  made_for_kids INTEGER DEFAULT 0,
  location TEXT DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS articles (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  excerpt TEXT DEFAULT '',
  body TEXT NOT NULL,
  ctype TEXT DEFAULT 'Article',
  category TEXT DEFAULT 'General',
  cover_url TEXT DEFAULT '',
  likes INTEGER DEFAULT 0,
  views INTEGER DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'job',
  title TEXT NOT NULL,
  company TEXT DEFAULT '',
  location TEXT DEFAULT '',
  salary TEXT DEFAULT '',
  job_type TEXT DEFAULT '',
  description TEXT DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS likes (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE(user_id, target_type, target_id)
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id ${pk},
  subscriber_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  UNIQUE(subscriber_id, channel_id)
);
CREATE TABLE IF NOT EXISTS playlists (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS playlist_items (
  id ${pk},
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id ${pk},
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT DEFAULT '',
  ref_type TEXT DEFAULT '',
  ref_id INTEGER DEFAULT 0,
  read INTEGER DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS servers (
  id ${pk},
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  is_public INTEGER DEFAULT 1,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS server_members (
  server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at BIGINT NOT NULL,
  PRIMARY KEY (server_id, user_id)
);
CREATE TABLE IF NOT EXISTS channels (
  id ${pk},
  server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT DEFAULT 'text',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id ${pk},
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT DEFAULT '',
  file_url TEXT DEFAULT '',
  file_type TEXT DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS direct_messages (
  id ${pk},
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dm_parties ON direct_messages(sender_id, receiver_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_target ON comments(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_likes_target ON likes(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_likes_user ON likes(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_id);
CREATE INDEX IF NOT EXISTS idx_videos_user ON videos(user_id);
CREATE INDEX IF NOT EXISTS idx_shorts_user ON shorts(user_id);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_sub_channel ON subscriptions(channel_id);
CREATE TABLE IF NOT EXISTS qbk_accounts (
  id ${pk},
  name TEXT NOT NULL,
  gmail TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  plan TEXT,
  sub_expires BIGINT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS qbk_keys (
  id ${pk},
  key TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL,
  expires_on BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unused',
  used_by BIGINT,
  used_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS qbk_signals (
  id ${pk},
  qid BIGINT NOT NULL,
  pair TEXT NOT NULL,
  direction TEXT NOT NULL,
  confidence REAL,
  duration_sec INTEGER,
  stake REAL,
  kind TEXT NOT NULL DEFAULT 'signal',
  result TEXT,
  net REAL,
  detail TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_qbk_signals_qid ON qbk_signals(qid, id);
CREATE TABLE IF NOT EXISTS qbk_bot_state (
  id ${pk},
  qid BIGINT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reports (
  id ${pk},
  reporter_id INTEGER NOT NULL,
  reported_user_id INTEGER NOT NULL,
  server_id INTEGER,
  reason TEXT DEFAULT '',
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS push_tokens (
  id ${pk},
  user_id INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  platform TEXT DEFAULT 'android',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_tokens(user_id);
`;
}

function splitStatements(sql) {
  return sql.split(/;\s*\n/).map(s => s.trim()).filter(s => s && s !== ";").map(s => (s.endsWith(";") ? s : s + ";"));
}

let db;

if (process.env.PG_MEM === "1") {
  /* In-memory Postgres (pg-mem) — used by the test suite. */
  const { newDb } = require("pg-mem");
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
  db = makePg(pool, true);
  db.ready = (async () => {
    for (const st of splitStatements(schema("SERIAL PRIMARY KEY"))) await pool.query(st);
    await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS banner_url TEXT DEFAULT ''");
    await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS socials TEXT DEFAULT '[]'");
    await pool.query("ALTER TABLE qbk_signals ADD COLUMN IF NOT EXISTS detail TEXT");
  })();
} else if (process.env.DATABASE_URL) {
  /* Real Postgres. */
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 20 });
  pool.on("error", e => console.error("pg pool error", e));
  db = makePg(pool, false);
  db.ready = (async () => {
    for (const st of splitStatements(schema("SERIAL PRIMARY KEY"))) await pool.query(st);
    try { await pool.query("ALTER TABLE users ADD COLUMN socials TEXT DEFAULT '[]'"); } catch (e) {}
    try { await pool.query("ALTER TABLE servers ADD COLUMN description TEXT DEFAULT ''"); } catch (e) {}
    try { await pool.query("ALTER TABLE servers ADD COLUMN is_public INTEGER DEFAULT 1"); } catch (e) {}
    try { await pool.query("ALTER TABLE shorts ADD COLUMN made_for_kids INTEGER DEFAULT 0"); } catch (e) {}
    try { await pool.query("ALTER TABLE shorts ADD COLUMN location TEXT DEFAULT ''"); } catch (e) {}
    try { await pool.query("ALTER TABLE qbk_signals ADD COLUMN detail TEXT"); } catch (e) {}
    console.log("Postgres schema ready");
  })().catch(e => { console.error("pg schema failed", e); process.exit(1); });
} else {
  /* SQLite (default). */
  const { DatabaseSync } = require("node:sqlite");
  const DB_PATH = process.env.DB_PATH || path.join(__dirname, "..", "flux.db");
  const sq = new DatabaseSync(DB_PATH);
  sq.exec("PRAGMA journal_mode = WAL;");
  sq.exec(schema("INTEGER PRIMARY KEY AUTOINCREMENT"));
  try { sq.exec("ALTER TABLE users ADD COLUMN banner_url TEXT DEFAULT ''"); } catch (e) {}
  try { sq.exec("ALTER TABLE users ADD COLUMN socials TEXT DEFAULT '[]'"); } catch (e) {}
  try { sq.exec("ALTER TABLE servers ADD COLUMN description TEXT DEFAULT ''"); } catch (e) {}
  try { sq.exec("ALTER TABLE servers ADD COLUMN is_public INTEGER DEFAULT 1"); } catch (e) {}
  try { sq.exec("ALTER TABLE shorts ADD COLUMN made_for_kids INTEGER DEFAULT 0"); } catch (e) {}
  try { sq.exec("ALTER TABLE shorts ADD COLUMN location TEXT DEFAULT ''"); } catch (e) {}
  try { sq.exec("ALTER TABLE qbk_signals ADD COLUMN detail TEXT"); } catch (e) {}
  db = {
    isPg: false,
    prepare(sql) {
      const st = sq.prepare(sql);
      return {
        get: (...p) => st.get(...p) || null,
        all: (...p) => st.all(...p),
        run: (...p) => { const r = st.run(...p); return { lastInsertRowid: Number(r.lastInsertRowid), changes: r.changes }; },
      };
    },
    exec: sql => sq.exec(sql),
    close: () => sq.close(),
    ready: Promise.resolve(),
  };
}

function makePg(pool, isMem) {
  return {
    isPg: true,
    _pool: pool,
    prepare(sql) {
      let i = 0;
      let text = sql.replace(/\?/g, () => "$" + ++i);
      const hadOrIgnore = /INSERT OR IGNORE INTO/i.test(sql);
      text = text.replace(/INSERT OR IGNORE INTO/gi, "INSERT INTO");
      const isInsert = /^\s*insert\s/i.test(sql);
      const noReturningId = /insert\s+(or\s+ignore\s+)?into\s+server_members/i.test(sql);
      if (isInsert && !noReturningId && !/returning\s/i.test(sql)) {
        text += (hadOrIgnore ? " ON CONFLICT DO NOTHING" : "") + " RETURNING id";
      } else if (isInsert && noReturningId && hadOrIgnore && !/returning\s/i.test(sql)) {
        text += " ON CONFLICT DO NOTHING";
      }
      return {
        get: async (...p) => (await pool.query(text, p)).rows[0] || null,
        all: async (...p) => (await pool.query(text, p)).rows,
        run: async (...p) => {
          const r = await pool.query(text, p);
          return { lastInsertRowid: r.rows[0] ? Number(r.rows[0].id) : 0, changes: r.rowCount };
        },
      };
    },
    exec: async sql => { for (const st of splitStatements(sql)) await pool.query(st); },
    close: async () => { try { await pool.end(); } catch (e) { /* ignore */ } },
  };
}

module.exports = db;
