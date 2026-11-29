import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'padel.db');

export const db = new Database(DB_PATH);

// Enable WAL mode for concurrency & strict foreign keys
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tournaments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mode TEXT NOT NULL CHECK (mode IN ('americano', 'mexicano')),
    points_per_game INTEGER NOT NULL DEFAULT 24,
    courts INTEGER NOT NULL DEFAULT 1 CHECK (courts IN (1, 2)),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
    season TEXT NOT NULL,
    telegram_sent INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT
  );

  CREATE TABLE IF NOT EXISTS tournament_participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
    display_name TEXT NOT NULL,
    is_guest INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'removed')),
    joined_round INTEGER NOT NULL DEFAULT 1,
    final_place INTEGER,
    points_awarded INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    round_number INTEGER NOT NULL,
    court_number INTEGER NOT NULL DEFAULT 1,
    team1_p1 INTEGER NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
    team1_p2 INTEGER NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
    team2_p1 INTEGER NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
    team2_p2 INTEGER NOT NULL REFERENCES tournament_participants(id) ON DELETE CASCADE,
    score1 INTEGER,
    score2 INTEGER,
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS joke_usage (
    fact_key TEXT PRIMARY KEY,
    fact_text TEXT NOT NULL,
    times_used INTEGER NOT NULL DEFAULT 0,
    last_used_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS commentary_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    messages_json TEXT NOT NULL,
    used_keys_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_tournaments_status ON tournaments(status);
  CREATE INDEX IF NOT EXISTS idx_tournaments_season ON tournaments(season);
  CREATE INDEX IF NOT EXISTS idx_participants_tournament ON tournament_participants(tournament_id);
  CREATE INDEX IF NOT EXISTS idx_matches_tournament ON matches(tournament_id);
`);

/**
 * Returns quarterly season string like "IV/2026"
 */
export function getSeasonLabel(date: Date = new Date()): string {
  const month = date.getMonth(); // 0..11
  const year = date.getFullYear();
  const quarterNumerals = ['I', 'II', 'III', 'IV'];
  const q = quarterNumerals[Math.floor(month / 3)];
  return `${q}/${year}`;
}

/**
 * Creates an atomic single-file SQLite snapshot and keeps the 25 latest backups
 */
export function createDatabaseBackup(reason: string): void {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetPath = path.join(BACKUP_DIR, `padel-${stamp}-${safeReason}.db`);
    db.prepare('VACUUM INTO ?').run(targetPath);

    // Prune older backups beyond the most recent 25
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => f.endsWith('.db'))
      .map((f) => ({
        name: f,
        fullPath: path.join(BACKUP_DIR, f),
        mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);

    for (const old of files.slice(25)) {
      fs.unlinkSync(old.fullPath);
    }
  } catch (err) {
    console.error('[Backup] Failed to create DB snapshot:', err);
  }
}
