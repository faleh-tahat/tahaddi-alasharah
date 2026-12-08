// SQLite schema, migrations and backup helpers. Uses Node's built-in node:sqlite (no native packages to install).
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_VERSION = 2;
/** v2: each team may use each ability once, so an ability can appear once per team in a match. */
const toPerTeamAbilities = `
CREATE TABLE ability_uses_v2 (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  ability TEXT NOT NULL, team INTEGER NOT NULL, round INTEGER NOT NULL,
  progress INTEGER NOT NULL, target INTEGER NOT NULL, outcome TEXT NOT NULL,
  PRIMARY KEY (match_id, ability, team)
);
INSERT INTO ability_uses_v2 SELECT match_id, ability, team, round, progress, target, outcome FROM ability_uses;
DROP TABLE ability_uses;
ALTER TABLE ability_uses_v2 RENAME TO ability_uses;`;
const schema = `
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  text TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ranked', 'list')),
  difficulty TEXT NOT NULL,
  criterion TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  sources TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  used_at INTEGER, used_match TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS questions_pick ON questions (status, used_at, category_id, difficulty);
CREATE TABLE IF NOT EXISTS answers (
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 10),
  text TEXT NOT NULL, points INTEGER NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (question_id, position)
);
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('open', 'finished')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER, winner TEXT,
  host TEXT NOT NULL, judge TEXT, invite TEXT NOT NULL DEFAULT '', pin TEXT NOT NULL DEFAULT '',
  expires INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL, phase TEXT NOT NULL, timer_ends INTEGER, state TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS matches_timer ON matches (timer_ends) WHERE timer_ends IS NOT NULL;
CREATE TABLE IF NOT EXISTS match_teams (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, name TEXT NOT NULL, score INTEGER NOT NULL, standing INTEGER NOT NULL,
  PRIMARY KEY (match_id, position)
);
CREATE TABLE IF NOT EXISTS match_rounds (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  number INTEGER NOT NULL, question_id TEXT NOT NULL, question_text TEXT NOT NULL, category TEXT NOT NULL,
  golden INTEGER NOT NULL, points TEXT NOT NULL, found INTEGER NOT NULL, misses INTEGER NOT NULL, status TEXT NOT NULL,
  PRIMARY KEY (match_id, number)
);
CREATE TABLE IF NOT EXISTS question_usage (
  question_id TEXT NOT NULL, match_id TEXT NOT NULL, round INTEGER NOT NULL, used_at INTEGER NOT NULL,
  PRIMARY KEY (question_id, match_id)
);
CREATE TABLE IF NOT EXISTS ability_uses (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  ability TEXT NOT NULL, team INTEGER NOT NULL, round INTEGER NOT NULL,
  progress INTEGER NOT NULL, target INTEGER NOT NULL, outcome TEXT NOT NULL,
  PRIMARY KEY (match_id, ability)
);
CREATE TABLE IF NOT EXISTS moves (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, at INTEGER NOT NULL, action TEXT NOT NULL, team INTEGER, detail TEXT NOT NULL,
  PRIMARY KEY (match_id, seq)
);
CREATE TABLE IF NOT EXISTS command_receipts (
  match_id TEXT NOT NULL, action_id TEXT NOT NULL, PRIMARY KEY (match_id, action_id)
);`;

export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  const version = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  if (version < SCHEMA_VERSION) {
    db.exec('BEGIN');
    try {
      db.exec(schema);
      if (version < 2) db.exec(toPerTeamAbilities);
      db.exec('PRAGMA user_version = ' + SCHEMA_VERSION);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return db;
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Writes a consistent copy of the live database (safe while the game is running). */
export function backupTo(db: DatabaseSync, target: string) {
  mkdirSync(dirname(target), { recursive: true });
  db.prepare('VACUUM INTO ?').run(target);
}

/** Checks that a file is a game database before it replaces the live one. */
export function inspectBackup(file: string) {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(row => row.name));
    const ok = ['categories', 'questions', 'answers', 'matches'].every(name => tables.has(name));
    if (!ok) return undefined;
    const count = (table: string) => Number((db!.prepare('SELECT COUNT(*) AS n FROM ' + table).get() as { n: number }).n);
    return { questions: count('questions'), matches: count('matches') };
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

/** Replaces the database file. The caller must have closed the live connection first. */
export function replaceDatabase(path: string, source: string) {
  for (const suffix of ['-wal', '-shm']) if (existsSync(path + suffix)) rmSync(path + suffix);
  copyFileSync(source, path);
}
